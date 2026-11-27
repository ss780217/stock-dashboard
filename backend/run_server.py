import os
import socket

import uvicorn


def main() -> None:
    port = int(os.getenv("PORT", "8000"))
    sockets: list[socket.socket] = []

    # Bind IPv4 (0.0.0.0) for 127.0.0.1 & LAN phone access
    sock4 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock4.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    sock4.bind(("0.0.0.0", port))
    sock4.listen(128)
    sockets.append(sock4)

    # Bind IPv6 (::1) so `localhost` resolving to ::1 works in any browser/webview
    try:
        sock6 = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
        sock6.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock6.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        sock6.bind(("::1", port))
        sock6.listen(128)
        sockets.append(sock6)
    except OSError:
        pass

    config = uvicorn.Config("main:app", host="0.0.0.0", port=port, log_level="info")
    server = uvicorn.Server(config)
    server.run(sockets=sockets)


if __name__ == "__main__":
    main()
