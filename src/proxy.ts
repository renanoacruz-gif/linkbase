import { NextResponse, type NextRequest } from "next/server";

// Redireciona páginas sem sessão para o login. A autorização real acontece na API.
export function proxy(req: NextRequest) {
  if (!req.cookies.get("lb_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = req.nextUrl.pathname === "/" ? "" : `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next|login|privacidade|sw\\.js|manifest\\.webmanifest|icons|favicon\\.ico|robots\\.txt|offline).*)"],
};
