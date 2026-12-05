"""FastAPI OCR and Document Parsing Service (PyMuPDF + OpenCV + Tesseract + pandas)."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import cv2
import fitz  # PyMuPDF
import numpy as np
import pandas as pd
import pytesseract
from fastapi import FastAPI, HTTPException
from PIL import Image, ImageSequence
from pydantic import BaseModel

STORAGE_DIR = Path(os.getenv("STORAGE_DIR", "/data/uploads")).resolve()
OCR_DPI = int(os.getenv("OCR_DPI", "300"))
OCR_LANG = os.getenv("OCR_LANG", "eng")
TESSERACT_CMD = os.getenv("TESSERACT_CMD")
if TESSERACT_CMD:
    pytesseract.pytesseract.tesseract_cmd = TESSERACT_CMD

app = FastAPI(title="DocIntel OCR Service", version="1.0.0")


class ProcessRequest(BaseModel):
    storage_key: str
    file_kind: str
    batch_size: int = 25


def safe_resolve(storage_key: str) -> Path:
    target = (STORAGE_DIR / storage_key).resolve()
    if not str(target).startswith(str(STORAGE_DIR)):
        raise HTTPException(status_code=400, detail="Invalid storage_key")
    if not target.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return target


def preprocess_for_ocr(img_bgr: np.ndarray) -> np.ndarray:
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    if w < 1200:
        scale = min(2.5, 1400.0 / max(1, w))
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    denoised = cv2.fastNlMeansDenoising(gray, h=10)
    thresh = cv2.adaptiveThreshold(
        denoised, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 31, 11
    )
    return thresh


def run_tesseract(img_bgr: np.ndarray) -> tuple[str, float]:
    prep = preprocess_for_ocr(img_bgr)
    data = pytesseract.image_to_data(
        prep, lang=OCR_LANG, output_type=pytesseract.Output.DICT
    )
    words = []
    confs = []
    for txt, conf in zip(data.get("text", []), data.get("conf", [])):
        if txt and txt.strip():
            words.append(txt.strip())
            try:
                c = float(conf)
                if c >= 0:
                    confs.append(c)
            except ValueError:
                pass
    text = pytesseract.image_to_string(prep, lang=OCR_LANG).strip()
    avg_conf = round(sum(confs) / len(confs), 2) if confs else 0.0
    return text, avg_conf


def process_pdf(path: Path) -> dict[str, Any]:
    try:
        doc = fitz.open(str(path))
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Corrupted PDF: {exc}") from exc

    pages = []
    text_pages = 0
    ocr_pages = 0
    confs = []

    for idx in range(len(doc)):
        page = doc[idx]
        text = page.get_text("text").strip()
        if len(text) >= 20:
            text_pages += 1
            confs.append(100.0)
            pages.append(
                {
                    "page_no": idx + 1,
                    "method": "text",
                    "text": text,
                    "ocr_confidence": 100.0,
                }
            )
        else:
            ocr_pages += 1
            pix = page.get_pixmap(dpi=OCR_DPI)
            arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
                pix.height, pix.width, pix.n
            )
            bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR) if pix.n == 3 else cv2.cvtColor(arr, cv2.COLOR_RGBA2BGR)
            ocr_text, conf = run_tesseract(bgr)
            confs.append(conf)
            pages.append(
                {
                    "page_no": idx + 1,
                    "method": "ocr",
                    "text": ocr_text,
                    "ocr_confidence": conf,
                }
            )

    doc.close()
    source_type = (
        "digital_pdf"
        if ocr_pages == 0
        else "scanned_pdf"
        if text_pages == 0
        else "mixed_pdf"
    )
    return {
        "source_type": source_type,
        "page_count": len(pages),
        "avg_ocr_confidence": round(sum(confs) / len(confs), 2) if confs else None,
        "pages": pages,
    }


def process_image(path: Path) -> dict[str, Any]:
    pages = []
    confs = []
    try:
        with Image.open(path) as pil_img:
            for idx, frame in enumerate(ImageSequence.Iterator(pil_img)):
                rgb = np.array(frame.convert("RGB"))
                bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
                text, conf = run_tesseract(bgr)
                confs.append(conf)
                pages.append(
                    {
                        "page_no": idx + 1,
                        "method": "ocr",
                        "text": text,
                        "ocr_confidence": conf,
                    }
                )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Corrupted image: {exc}") from exc

    return {
        "source_type": "image",
        "page_count": len(pages),
        "avg_ocr_confidence": round(sum(confs) / len(confs), 2) if confs else None,
        "pages": pages,
    }


def process_spreadsheet(path: Path, file_kind: str) -> dict[str, Any]:
    pages = []
    try:
        if file_kind == "csv":
            df = pd.read_csv(path, dtype=str).fillna("")
            pages.append(
                {
                    "page_no": 1,
                    "sheet_name": "CSV",
                    "method": "sheet",
                    "text": df.to_csv(index=False),
                    "ocr_confidence": 100.0,
                    "rows": df.to_dict(orient="records"),
                }
            )
        else:
            engine = "openpyxl" if file_kind == "xlsx" else "xlrd"
            sheets = pd.read_excel(path, sheet_name=None, dtype=str, engine=engine)
            for idx, (name, df) in enumerate(sheets.items()):
                df = df.fillna("")
                pages.append(
                    {
                        "page_no": idx + 1,
                        "sheet_name": str(name),
                        "method": "sheet",
                        "text": df.to_csv(index=False),
                        "ocr_confidence": 100.0,
                        "rows": df.to_dict(orient="records"),
                    }
                )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Corrupted spreadsheet: {exc}") from exc

    return {
        "source_type": "csv" if file_kind == "csv" else "spreadsheet",
        "page_count": len(pages),
        "avg_ocr_confidence": 100.0,
        "pages": pages,
    }


@app.get("/health")
def health():
    return {"status": "ok", "service": "ocr"}


@app.post("/process")
def process(req: ProcessRequest):
    path = safe_resolve(req.storage_key)
    if req.file_kind == "pdf":
        return process_pdf(path)
    if req.file_kind in ("png", "jpeg", "tiff"):
        return process_image(path)
    if req.file_kind in ("xlsx", "xls", "csv"):
        return process_spreadsheet(path, req.file_kind)
    raise HTTPException(status_code=400, detail=f"Unsupported file_kind: {req.file_kind}")
