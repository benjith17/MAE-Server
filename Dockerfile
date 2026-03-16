FROM manimcommunity/manim:stable

# The base image runs as a non-root user — switch to root to install Node.js
USER root

RUN apt-get update && apt-get install -y curl && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y nodejs && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

RUN mkdir -p /app/videos

EXPOSE 3000

CMD ["node", "server.js"]