FROM golang:1.25-alpine AS builder
ARG GOPROXY=https://goproxy.cn,https://proxy.golang.org,direct
ENV GOPROXY=${GOPROXY}
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/inlands-backend ./cmd/server

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata wget && mkdir -p /data/uploads
WORKDIR /app
COPY --from=builder /out/inlands-backend /app/inlands-backend
EXPOSE 4000
ENTRYPOINT ["/app/inlands-backend"]
