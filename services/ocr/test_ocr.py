from pathlib import Path
from app import process_spreadsheet


def test_csv_parsing(tmp_path: Path):
    csv_file = tmp_path / "sample.csv"
    csv_file.write_text(
        "invoice_number,invoice_date,supplier_name,total,currency\nINV-001,2026-01-10,Acme Corp,110.00,USD\n",
        encoding="utf-8",
    )
    res = process_spreadsheet(csv_file, "csv")
    assert res["source_type"] == "csv"
    assert res["page_count"] == 1
    assert res["pages"][0]["rows"][0]["invoice_number"] == "INV-001"
