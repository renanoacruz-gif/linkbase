import { NextResponse, type NextRequest } from "next/server";

// Redireciona páginas sem sessão para o login. A autorização real acontece na API.
export function proxy(req: NextRequest) {
  if (!req.cookies.get("lb_session")) {
    const url = req.nextUrl.clone();
    // Visitante na raiz vê a página de apresentação (o app instalado segue direto para o login).
    if (url.pathname === "/" && url.searchParams.get("source") !== "pwa") {
      url.pathname = "/conheca";
      const res = NextResponse.rewrite(url);
      res.headers.set("x-lb-public", "1");
      return res;
    }
    url.pathname = "/login";
    url.search = req.nextUrl.pathname === "/" ? "" : `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next|login|conheca|lp|privacidade|sw\\.js|manifest\\.webmanifest|icons|favicon\\.ico|robots\\.txt|offline).*)"],
};
