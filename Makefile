.PHONY: build web check

build: web
	go build -o monstera .

web:
	cd web && npm run build

check:
	node --test --test-concurrency=2 web/tests/*.test.mjs
	cd web && npm run check && npm run build && npm run build:pwa
	go vet ./...
	go test -race ./...
