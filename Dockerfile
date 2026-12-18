# Node 18 已于 2025-04 EOL，不再有安全补丁
FROM node:22-alpine

WORKDIR /app

# 先装依赖，利用镜像层缓存（package-lock.json 变了才会重装）
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# 只拷运行时需要的两个东西：服务端入口 + 前端静态资源。
# 不拷 dist/ docs/ tests/ *.docx，避免把 300MB+ 的打包产物带进镜像。
COPY server.js rules-engine.js ./
COPY public ./public

# 不以 root 运行
USER node

EXPOSE 3000

# 探活：直接打首页（server.js 尚未提供 /healthz）
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.PORT||3000)+'/',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["node", "server.js"]
