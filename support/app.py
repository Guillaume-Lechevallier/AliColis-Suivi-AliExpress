import argparse
from collections import defaultdict, deque
from email.message import EmailMessage
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import ip_address
import os
from pathlib import Path
import re
import smtplib
import ssl
from threading import BoundedSemaphore, Lock
from time import monotonic
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parent
ORIGIN = "https://alicolis.lechevallier-guillaume.com"
EMAIL = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
RATE_LOCK = Lock()
ATTEMPTS = deque()
BY_CLIENT = defaultdict(int)
SMTP_SLOTS = BoundedSemaphore(3)


def allow_attempt(client):
    with RATE_LOCK:
        now = monotonic()
        while ATTEMPTS and ATTEMPTS[0][0] <= now - 3600:
            _, expired = ATTEMPTS.popleft()
            BY_CLIENT[expired] -= 1
            if not BY_CLIENT[expired]:
                del BY_CLIENT[expired]
        if len(ATTEMPTS) >= 50 or BY_CLIENT.get(client, 0) >= 5:
            return False
        ATTEMPTS.append((now, client))
        BY_CLIENT[client] += 1
        return True


def submit_mail(values=None):
    sender = os.environ["ALICOLIS_SMTP_FROM"]
    recipient = os.environ["ALICOLIS_SUPPORT_TO"]
    password = "".join(Path(os.environ["ALICOLIS_SMTP_SECRET"]).read_text().split())
    with smtplib.SMTP("smtp.gmail.com", 587, timeout=12) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        smtp.login(sender, password)
        if values is not None:
            message = EmailMessage()
            message["From"] = sender
            message["To"] = recipient
            message["Reply-To"] = values["email"]
            message["Subject"] = f"[AliColis] {values['subject']}"
            message.set_content(f"Adresse de réponse : {values['email']}\n\n{values['message']}")
            smtp.send_message(message)


class Support(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(10)
        super().setup()

    def log_message(self, *_):
        pass

    def respond(self, status, body=b"", content_type="text/plain; charset=utf-8", location=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        # A same-origin navigation POST must retain Origin for the form check.
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        if location:
            self.send_header("Location", location)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def form(self, text="", values=None, status=200):
        values = values or {}
        replacements = {
            "STATUS": f'<p class="feedback" role="status">{escape(text)}</p>' if text else "",
            **{field.upper(): escape(values.get(field, "")) for field in ("email", "subject", "message")},
        }
        template = (ROOT / "index.html").read_text(encoding="utf-8")
        html = re.sub(r"<!--(STATUS|EMAIL|SUBJECT|MESSAGE)-->", lambda match: replacements[match[1]], template)
        self.respond(status, html.encode("utf-8"), "text/html; charset=utf-8")

    def do_GET(self):
        url = urlsplit(self.path)
        if url.path == "/":
            self.form("Ton message a été envoyé." if url.query == "envoye=1" else "")
            return
        if url.path == "/health":
            self.respond(200, b"ok\n")
            return
        assets = {
            "/confidentialite": (ROOT / "confidentialite.html", "text/html; charset=utf-8"),
            "/robots.txt": (ROOT / "robots.txt", "text/plain; charset=utf-8"),
            "/sitemap.xml": (ROOT / "sitemap.xml", "application/xml; charset=utf-8"),
            "/google6459fb6e21097926.html": (ROOT / "google6459fb6e21097926.html", "text/html; charset=utf-8"),
            "/style.css": (ROOT / "style.css", "text/css; charset=utf-8"),
            "/icone.png": (ROOT.parent / "icons/alicolis-128.png", "image/png"),
        }
        if url.path in assets:
            path, content_type = assets[url.path]
            self.respond(200, path.read_bytes(), content_type)
        else:
            self.respond(404, "Page introuvable".encode("utf-8"))

    do_HEAD = do_GET

    def do_POST(self):
        if self.path != "/contact":
            self.respond(404)
            return
        if self.headers.get("Origin") != ORIGIN:
            self.form("Ouvre la page d’assistance dans Chrome, puis réessaie l’envoi.", status=403)
            return
        if self.headers.get_content_type() != "application/x-www-form-urlencoded":
            self.respond(415)
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 40000:
                self.respond(413)
                return
            fields = parse_qs(self.rfile.read(size).decode("ascii"), max_num_fields=4, errors="strict")
        except (ValueError, TimeoutError):
            self.form("Le formulaire est invalide.", status=400)
            return
        if fields.get("website"):
            self.respond(303, location="/?envoye=1")
            return
        values = {key: fields.get(key, [""])[0].strip() for key in ("email", "subject", "message")}
        email, subject, message = (values[key] for key in ("email", "subject", "message"))
        if (len(email) > 254 or not EMAIL.fullmatch(email) or not 1 <= len(subject) <= 120
                or not subject.isprintable() or not 1 <= len(message) <= 3000):
            self.form("Vérifie l’adresse e-mail, le sujet et le message.", values, status=400)
            return
        try:
            client = str(ip_address(self.headers.get("X-AliColis-Client", "")))
        except ValueError:
            self.respond(403)
            return
        if not allow_attempt(client):
            self.form("Trop de tentatives. Réessaie dans une heure.", values, status=429)
            return
        if not SMTP_SLOTS.acquire(blocking=False):
            self.form("Le formulaire est occupé. Réessaie dans un instant.", values, status=503)
            return
        try:
            submit_mail(values)
        except (OSError, KeyError, smtplib.SMTPException):
            self.form("L’envoi est momentanément indisponible. Réessaie plus tard.", values, status=503)
        else:
            self.respond(303, location="/?envoye=1")
        finally:
            SMTP_SLOTS.release()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check-smtp", action="store_true")
    args = parser.parse_args()
    if args.check_smtp:
        try:
            submit_mail()
        except (OSError, KeyError, smtplib.SMTPException) as error:
            print(f"Échec de la vérification SMTP ({type(error).__name__}).")
            raise SystemExit(1)
        print("Authentification SMTP réussie.")
    else:
        ThreadingHTTPServer(("127.0.0.1", 8876), Support).serve_forever()
