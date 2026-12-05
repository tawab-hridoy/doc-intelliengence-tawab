import { NextRequest, NextResponse } from 'next/server';

const API_BASE = process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000';
const API_KEY = process.env.WEB_API_KEY || 'dev-local-key-change-me';

async function proxy(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const targetUrl = new URL(`/api/${path.join('/')}`, API_BASE);
  targetUrl.search = req.nextUrl.search;

  const headers = new Headers();
  headers.set('x-api-key', API_KEY);
  const ct = req.headers.get('content-type');
  if (ct) headers.set('content-type', ct);

  const init: RequestInit = {
    method: req.method,
    headers,
  };

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = await req.arrayBuffer();
  }

  try {
    const upstream = await fetch(targetUrl.toString(), init);
    const outHeaders = new Headers();
    const outCt = upstream.headers.get('content-type');
    if (outCt) outHeaders.set('content-type', outCt);
    const outDisp = upstream.headers.get('content-disposition');
    if (outDisp) outHeaders.set('content-disposition', outDisp);

    const buf = await upstream.arrayBuffer();
    return new NextResponse(buf, {
      status: upstream.status,
      headers: outHeaders,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: `Backend API unreachable (${err.message})` },
      { status: 502 },
    );
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const PUT = proxy;
export const DELETE = proxy;
