FROM python:3.12-slim
WORKDIR /app
COPY support/app.py support/index.html support/confidentialite.html support/style.css ./support/
COPY icons/alicolis-128.png ./icons/
USER 1000:1000
ENTRYPOINT ["python", "/app/support/app.py"]
