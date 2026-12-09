FROM node:26-slim AS frontend
WORKDIR /root
COPY action-parser/package.json action-parser/tsconfig.json /root/action-parser/
COPY rwx-loader/package.json rwx-loader/tsconfig.json /root/rwx-loader/
COPY frontend/package.json frontend/angular.json frontend/tsconfig*.json frontend/transloco.config.ts /root/frontend/
COPY frontend/public /root/frontend/public
COPY action-parser/src /root/action-parser/src
COPY rwx-loader/src /root/rwx-loader/src
COPY frontend/src /root/frontend/src
COPY package.json package-lock.json /root/
RUN npm -w action-parser -w rwx-loader -w frontend ci --include-workspace-root && \
    npm -w frontend run build:prod && \
    rm -r .npm action-parser rwx-loader frontend node_modules


FROM python:3.14-alpine AS python
EXPOSE 8080
WORKDIR /backend
ENV PATH="/venv/bin:$PATH"
ENV LEMURIA_DATABASE_URL="file:/app.db"
ENV LEMURIA_COOKIE_SECURE="true"
COPY backend-py /backend/
COPY --from=frontend --chown=nobody:nobody /root/static /backend/static
RUN python -m venv /venv && \
    pip install --no-cache-dir -r /backend/requirements.txt && \
    chown nobody: -R /root /backend
CMD ["hypercorn", "--config", "hypercorn.toml", "app:app"]
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["python", "-c", "import sys,urllib.request; sys.exit(0) if urllib.request.urlopen('http://localhost:8080/readyz').status==200 else sys.exit(1)"]
VOLUME ["/app.db"]
USER nobody

FROM platformatic/node-caged:26-slim AS node
EXPOSE 8080
ENV LEMURIA_DATABASE_URL="file:/app.db"
ENV LEMURIA_COOKIE_SECURE="true"
WORKDIR /root
COPY backend /root/backend/
COPY --from=frontend --chown=nobody:nobody /root/static /static
COPY package.json package-lock.json /root/
RUN npm -w backend ci --include-workspace-root --ignore-scripts && \
    npm -w backend run build && \
    mv backend/dist / && \
    npm -w backend prune --omit=dev && \
    npx -y nm-prune --force && \
    mv node_modules / && \
    rm package*json && \
    rm -rf .cache .npm backend && \
    chown nobody: -R /root /dist /node_modules /static
CMD ["node", "/dist/src/main"]
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://localhost:8080/readyz').then(x=>x.status==200?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"]
VOLUME ["/app.db"]
USER nobody

FROM gcr.io/distroless/nodejs26-debian13:nonroot AS node-distroless
EXPOSE 8080
COPY --from=node --chown=nonroot:nonroot /node_modules /node_modules
COPY --from=node --chown=nonroot:nonroot /dist /dist
COPY --from=node --chown=nonroot:nonroot /static /static
ENV LEMURIA_DATABASE_URL="file:/app.db"
ENV LEMURIA_COOKIE_SECURE="true"
WORKDIR /dist/src
CMD ["main.js"]
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD ["/nodejs/bin/node", "-e", "fetch('http://localhost:8080/readyz').then(x=>x.status==200?process.exit(0):process.exit(1)).catch(()=>process.exit(1))"]
VOLUME ["/app.db"]
USER nonroot
