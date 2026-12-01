FROM node:20-alpine

# Baileys has a dependency fetched from Git, so git must be available
# during npm installation. Build tools are included for native modules.
RUN apk add --no-cache git python3 make g++

WORKDIR /app

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

ENV NODE_ENV=production

CMD ["npm", "start"]
