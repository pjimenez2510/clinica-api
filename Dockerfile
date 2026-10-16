# syntax=docker/dockerfile:1.7
# Imagen de producción de la API (chore/despliegue-vps).
#
# Lleva TODAS las dependencias, no sólo las de producción, a propósito: el CLI
# de Prisma (`migrate deploy`) y las semillas (`pnpm db:evaluacion`, que se
# corren dentro del contenedor) dependen de paquetes de desarrollo. Lo que no
# lleva es el código fuente de pruebas ni ningún secreto.

FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
# openssl ANTES de instalar: Prisma elige el binario de su motor según la
# versión que encuentra; sin él baja el de OpenSSL 1.1 e intenta descargar el
# bueno al arrancar, en un /app que es de solo lectura. tini recoge procesos.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl tini ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# generate no se conecta: sólo necesita que la URL exista.
RUN DATABASE_URL=postgresql://build@localhost/build pnpm prisma generate && pnpm build

FROM base AS runtime
ENV NODE_ENV=production TZ=UTC
# Dueño root y solo lectura para `node`: quien tome el proceso no reescribe
# el código. Los scripts `db:*` cargan `.env` con --env-file; vacío, manda el
# entorno.
COPY --from=build /app /app
RUN touch /app/.env
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main"]
