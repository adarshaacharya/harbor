# The sandbox for the owner assistant's file jobs: Python with the data packages, nothing else.
# It runs as root only to give each session its own unprivileged user (see runner.py); Compose drops every
# other capability, keeps the system read-only and gives it no internet.
FROM python:3.12-slim
RUN pip install --no-cache-dir pandas==3.1.0 openpyxl==3.1.5 matplotlib==3.11.2 reportlab==5.1.0 \
      xlsxwriter==3.3.1 pdfplumber==0.11.10 \
  && fc-cache -f >/dev/null 2>&1 || true
WORKDIR /app
COPY apps/sandbox/runner.py /app/runner.py
ENV SANDBOX_WORK=/work SANDBOX_PORT=8000 PYTHONUNBUFFERED=1
EXPOSE 8000
CMD ["python", "/app/runner.py"]
