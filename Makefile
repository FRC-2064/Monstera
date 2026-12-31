.PHONY: build web check

build: web
	go build -o monstera .

web:
	cd web && npm run build

check:
	cd web && npm run check && npm test && npm run build && npm run build:pwa
	go vet ./...
	go test -race ./...
