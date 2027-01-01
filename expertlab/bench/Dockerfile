FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg git && rm -rf /var/lib/apt/lists/*
COPY requirements*.txt /deps/
RUN pip install --no-cache-dir -r /deps/requirements.txt -r /deps/requirements-test.txt
ENV HOME=/tmp PYTHON_DOTENV_DISABLED=1 PYTHONPATH=/work ADMIN_ID=12345 TELEGRAM_TOKEN=123456:TESTTOKEN MONGO_URI=mongodb://127.0.0.1:27017 TEST_MONGO_URI=mongodb://127.0.0.1:27017
WORKDIR /work
RUN chown 10001:10001 /work
USER 10001:10001
