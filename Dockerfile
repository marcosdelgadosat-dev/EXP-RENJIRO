# Usa uma imagem leve do Node.js
FROM node:18-slim

# Define o diretório de trabalho dentro do contentor
WORKDIR /app

# Copia os ficheiros de dependências
COPY package*.json ./

# Instala apenas as dependências necessárias
RUN npm install --production

# Copia o resto dos ficheiros do projeto
COPY . .

# Expõe a porta que o servidor usa
EXPOSE 3000

# Comando para iniciar o servidor
CMD ["node", "server.js"]