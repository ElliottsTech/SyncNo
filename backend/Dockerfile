FROM node:20-slim

WORKDIR /app

# Install build tools for better-sqlite3 native module, plus the runtime
# libraries Chrome for Testing (puppeteer's bundled browser) needs. We do NOT
# install the Debian `chromium` package — that build traps (SIGTRAP) in this
# container environment, whereas puppeteer's own Chrome for Testing works.
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    wget \
    ca-certificates \
    unzip \
    fonts-liberation \
    fonts-arphic-uming \
    libasound2 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libpangocairo-1.0-0 \
    libcairo2 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxkbcommon0 \
    libxrandr2 \
    xdg-utils \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
# Let puppeteer download its own Chrome for Testing (postinstall hook).
RUN npm install
# Verify the bundled browser landed and is runnable.
RUN node -e "import('puppeteer').then(p=>p.default.executablePath()).then(p=>console.log('chrome at:',p))"

# The backup settings page shells out to these. node:slim does not include them,
# so "Test rclone connection" fails with spawn rclone ENOENT.
# rclone is pinned from the upstream zip. restic comes from Debian: the GitHub
# release download stalled on the production host.
# Build with `docker build --network=host` on the production host. apt-get update
# stalls on the compose bridge there.
# Not RCLONE_VERSION: rclone treats that environment name as its --version flag.
ARG RCLONE_RELEASE=1.76.1
RUN echo 'Acquire::ForceIPv4 "true"; Acquire::http::Timeout "20"; Acquire::Retries "2";' > /etc/apt/apt.conf.d/99net \
    && apt-get update && apt-get install -y --no-install-recommends sqlite3 restic \
    && wget -4 -q --timeout=60 --tries=3 "https://downloads.rclone.org/v${RCLONE_RELEASE}/rclone-v${RCLONE_RELEASE}-linux-amd64.zip" \
    && unzip -q "rclone-v${RCLONE_RELEASE}-linux-amd64.zip" \
    && cp "rclone-v${RCLONE_RELEASE}-linux-amd64/rclone" /usr/local/bin/rclone \
    && chmod 755 /usr/local/bin/rclone \
    && rm -rf "rclone-v${RCLONE_RELEASE}-linux-amd64.zip" "rclone-v${RCLONE_RELEASE}-linux-amd64" \
    && rm -rf /var/lib/apt/lists/* \
    && rclone version \
    && restic version \
    && sqlite3 -version

COPY . .

RUN mkdir -p data

EXPOSE 3002

CMD ["node", "src/index.js"]
