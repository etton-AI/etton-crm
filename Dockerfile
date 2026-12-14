FROM node:20-alpine

WORKDIR /app

# 服务端：登录认证 + 静态托管（仅脱敏公网版，不含内网真实数据）
COPY server.js auth.js ./
COPY site/ ./site/

EXPOSE 80
CMD ["node", "server.js"]
