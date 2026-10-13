# Makefile for DeepTerm project

PROJECT_NAME := deepterm
PROJECT_NAME_DARWIN := deepterm_mac
MAIN_ENTRY := src/deepterm.ts
OUT_DIR := build
OUT_FILE := $(OUT_DIR)/$(PROJECT_NAME)
OUT_FILE_DARWIN := $(OUT_DIR)/$(PROJECT_NAME_DARWIN)
WASM_FILE := deepseek.wasm
SHA256SUMS_FILE := $(OUT_DIR)/SHA256SUMS
# sha256sum есть в GNU coreutils (Linux); в macOS его нет — там используется shasum -a 256
SHA256 := $(shell command -v sha256sum >/dev/null 2>&1 && echo sha256sum || echo shasum -a 256)

.PHONY: all build builddarwin checksums clean install dev typecheck help

all: build

## Build the project executable using bun
build:
	@echo "🚀 Starting build..."
	@bun build $(MAIN_ENTRY) --compile --outfile $(OUT_FILE) --minify --target node
	@echo "📦 Copying files..."
	@mkdir -p $(OUT_DIR)
# 	@cp deepseek.wasm $(OUT_DIR)/
	@cp $(WASM_FILE) $(OUT_DIR)/
	@echo "✅ Executable created: $(OUT_FILE)"
	@$(MAKE) --no-print-directory checksums
	@echo "🎉 All done"

builddarwin:
	@echo "🚀 Starting build..."
	@bun build $(MAIN_ENTRY) --compile --outfile $(OUT_FILE_DARWIN) --minify --target=bun-darwin-x64
	@echo "✅ Executable created for darwin: $(OUT_FILE_DARWIN)"
	@$(MAKE) --no-print-directory checksums
	@echo "🎉 All done"

## Calculate and save SHA256 checksums of built binaries (for GitHub releases)
checksums:
	@echo "🔐 Calculating SHA256..."
	@cd $(OUT_DIR) && { \
		files=""; \
		for f in $(PROJECT_NAME) $(PROJECT_NAME_DARWIN); do \
			[ -f "$$f" ] && files="$$files $$f"; \
		done; \
		if [ -z "$$files" ]; then \
			echo "⚠️  Binaries not found in $(OUT_DIR)/ — run 'make build' first"; \
			exit 1; \
		fi; \
		$(SHA256) $$files > SHA256SUMS; \
		for f in $$files; do $(SHA256) "$$f" > "$$f.sha256"; done; \
		echo "📦 $(SHA256SUMS_FILE):"; \
		cat SHA256SUMS; \
		echo "✅ Checksums saved: $(SHA256SUMS_FILE) and *.sha256"; \
	}

## Typecheck TypeScript
typecheck:
	@echo "🔍 Running typecheck..."
	@bunx tsc --noEmit

## Install dependencies
install:
	@echo "📥 Installing dependencies..."
	@bun install

## Clean build artifacts
clean:
	@echo "🧹 Cleaning build artifacts..."
	@rm -rf $(OUT_DIR)
	@echo "✅ Clean complete"

## Run in development mode
dev:
	@echo "🔧 Starting development server..."
	@bun run --watch src/deepterm-api.ts

## Show help
help:
	@echo "DeepTerm Makefile"
	@echo ""
	@echo "Usage: make [target]"
	@echo ""
	@echo "Targets:"
	@echo "  all       - Build the project (default)"
	@echo "  build     - Compile executable with bun"
	@echo "  builddarwin - Cross-compile executable for macOS (x64)"
	@echo "  checksums - Calculate and save SHA256 of built binaries"
	@echo "  typecheck - Run TypeScript type checker"
	@echo "  install   - Install bun dependencies"
	@echo "  clean     - Remove build artifacts"
	@echo "  dev       - Start development server"
	@echo "  help      - Show this help"
	@echo ""
	@echo "Release artifacts: $(SHA256SUMS_FILE) + <binary>.sha256"
	@echo "Verify with: cd $(OUT_DIR) && $(SHA256) -c SHA256SUMS"
