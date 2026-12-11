#!/usr/bin/env python3
"""Starts PDF Studio Pro v5.0 for BOTH this PC and any Phone on the same Wi-Fi / Mobile Hotspot."""
import http.server
import socket
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8090


def get_lan_ips():
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127."):
            ips.append(ip)
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return ips


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


if __name__ == "__main__":
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("0.0.0.0", PORT), QuietHandler) as httpd:
        lan_ips = get_lan_ips()
        print("\n" + "=" * 58)
        print("  PDF Studio Pro v5.0 Server Running!")
        print("=" * 58)
        print(f"  PC par kholein    : http://localhost:{PORT}")
        if lan_ips:
            for ip in lan_ips:
                print(f"  Phone par kholein : http://{ip}:{PORT}")
        else:
            print(f"  Phone par kholein : http://<PC-KA-IP>:{PORT}")
        print("-" * 58)
        print("  Note: Phone aur PC same Wi-Fi ya Mobile Hotspot par hon.")
        print("  Band karne ke liye Ctrl + C dabaein.")
        print("=" * 58 + "\n")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nServer band ho gaya.")
