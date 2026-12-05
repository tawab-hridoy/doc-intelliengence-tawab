export interface ExtractedLineItem {
  description: string | null;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
}

export interface ExtractedInvoice {
  invoice_number: string | null;
  invoice_date: string | null; // YYYY-MM-DD
  supplier_name: string | null;
  customer_name: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  currency: string | null; // 3-letter ISO code
  line_items: ExtractedLineItem[];
  field_confidence: Record<string, number>;
  field_sources: Record<string, 'llm' | 'rules' | 'sheet'>;
  extraction_method: 'llm+rules' | 'llm' | 'rules' | 'sheet';
  raw_extraction?: Record<string, any>;
  page_from?: number;
  page_to?: number;
  sheet_name?: string;
  source_rows?: string;
}
