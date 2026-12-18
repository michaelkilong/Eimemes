// middleware.ts
import { NextRequest, NextResponse } from 'next/server';

const ADMIN_PREFIX = '/control-panel-92x';

type AdminRole = 'superadmin' | 'writer';

type AdminTokenPayload = {
  role: AdminRole;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isAdminRole(value: unknown): value is AdminRole {
  return value === 'superadmin' || value === 'writer';
}

const SUPERADMIN_ONLY = [
  '/control-panel-92x/team',
  '/control-panel-92x/gallery',
  '/control-panel-92x/messages',
];

const PUBLIC_ADMIN = [
  '/control-panel-92x',
  '/control-panel-92x/',
];

function decodeBase64Url(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error('Invalid JWT encoding');
  }
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function verifyAdminToken(token: string): Promise<AdminTokenPayload | null> {
  try {
    const secret = process.env.JWT_SECRET;
    if (!secret) return null;

    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const header: unknown = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(parts[0]))
    );
    if (!isRecord(header) || header.alg !== 'HS256') return null;

    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const isValid = await crypto.subtle.verify(
      'HMAC',
      key,
      decodeBase64Url(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!isValid) return null;

    const payload: unknown = JSON.parse(
      new TextDecoder().decode(decodeBase64Url(parts[1]))
    );
    if (!isRecord(payload)) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now() / 1000) {
      return null;
    }
    if ('nbf' in payload) {
      if (typeof payload.nbf !== 'number' || payload.nbf > Date.now() / 1000) {
        return null;
      }
    }
    if (!isAdminRole(payload.role)) return null;

    return { role: payload.role };
  } catch {
    return null;
  }
}

// CORS allowed origins
const ALLOWED_ORIGINS = [
  'https://eimemes.vercel.app',
  'http://localhost:3000',
];

async function handleAdminAuth(req: NextRequest): Promise<NextResponse | null> {
  const { pathname } = req.nextUrl;

  if (!pathname.startsWith(ADMIN_PREFIX)) return null;
  if (PUBLIC_ADMIN.some(p => pathname === p)) return null;

  const token = req.cookies.get('admin_token')?.value;
  if (!token) {
    return NextResponse.redirect(new URL(ADMIN_PREFIX, req.url));
  }

  const payload = await verifyAdminToken(token);
  if (!payload) {
    const res = NextResponse.redirect(new URL(ADMIN_PREFIX, req.url));
    res.cookies.delete('admin_token');
    return res;
  }

  const isSuperAdminRoute = SUPERADMIN_ONLY.some(p => pathname.startsWith(p));
  if (isSuperAdminRoute && payload.role !== 'superadmin') {
    return NextResponse.redirect(
      new URL('/control-panel-92x/dashboard?forbidden=1', req.url)
    );
  }

  return null;
}

function handleCORS(req: NextRequest): NextResponse | null {
  // Only apply to API routes
  if (!req.nextUrl.pathname.startsWith('/api/')) return null;

  const origin = req.headers.get('origin') || '';
  const response = NextResponse.next();

  if (ALLOWED_ORIGINS.includes(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Credentials', 'true');
  } else if (origin) {
    // Block unauthorized origins
    return new NextResponse(
      JSON.stringify({ error: 'CORS policy violation' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token');

  if (req.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: response.headers });
  }

  return response;
}

export async function middleware(req: NextRequest) {
  // Check CORS first for API routes
  const corsResponse = handleCORS(req);
  if (corsResponse) return corsResponse;

  // Then check admin auth
  const adminResponse = await handleAdminAuth(req);
  if (adminResponse) return adminResponse;

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/control-panel-92x/:path*',
    '/api/:path*',
  ],
};
