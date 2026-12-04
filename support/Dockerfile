FROM python:3.12-slim
WORKDIR /app
RUN install -d -m 0755 /app/support /app/icons
COPY --chmod=0644 support/app.py support/index.html support/confidentialite.html support/style.css ./support/
COPY --chmod=0644 icons/alicolis-128.png ./icons/
USER 1000:1000
ENTRYPOINT ["python", "/app/support/app.py"]
