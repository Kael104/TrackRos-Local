import { NextRequest, NextResponse } from "next/server";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The app has no login, so it only answers to local host names. The server
 * already listens on 127.0.0.1 only; this also stops a website whose domain is
 * pointed at 127.0.0.1 (DNS rebinding) from reading your data.
 */
export function middleware(request: NextRequest) {
  const host = (request.headers.get("host") ?? "").replace(/:\d+$/, "");

  if (!LOCAL_HOSTS.has(host)) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  return NextResponse.next();
}
