# fair-line live board. No runtime dependencies: Node runs the TypeScript sources directly.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json LICENSE ./
COPY src ./src
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
# Pass the key at run time: docker run -e ODDS_API_KEY ... (never bake it into the image).
ENTRYPOINT ["node", "src/cli.ts"]
CMD ["serve", "--sport", "upcoming", "--port", "8080", "--interval", "300"]
