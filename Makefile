# Thin wrapper around the just recipes, for people who reach for `make` first.
# Everything below is a one-line call into the component Justfiles — no logic
# lives here that `just` does not already do.
#
#   make address        fund a fresh devnet address (prints address + mnemonic)
#   make address ADA=50  same, with 50 tADA
#   make balance ADDRESS=addr_test1…   what that address holds
#   make whitelists-backup FILE=backup.tar.gz   copy the stored lists out
#   make whitelists-restore FILE=backup.tar.gz  put them back after a deploy
#   make dev            frontend on http://localhost:6222
#   make devnet         persistent local devnet
#   make build / test   the aggregated targets

SHELL := /bin/bash
ROOT := $(dir $(abspath $(lastword $(MAKEFILE_LIST))))

# Prefer just on PATH, fall back to a local copy, and explain when neither exists.
JUST := $(shell command -v just 2>/dev/null || { [ -x "$(ROOT).tools/bin/just" ] && echo "$(ROOT).tools/bin/just"; })

ADA ?= 1000

.PHONY: help address balance whitelists-backup whitelists-restore dev devnet build test clean

# The whitelists are runtime data, not build output: a wipe-and-deploy destroys
# them unless the directory lives on a volume (WHITELIST_DIR) or is backed up.
WHITELISTS ?= frontend/data/whitelists

help:
	@echo "make address [ADA=1000]  fund a new devnet address and print it"
	@echo "make balance ADDRESS=…  show what an address holds"
	@echo "make whitelists-backup FILE=lists.tar.gz   archive the stored lists"
	@echo "make whitelists-restore FILE=lists.tar.gz  restore them into $(WHITELISTS)"
	@echo "make dev                 frontend dev server on http://localhost:6222"
	@echo "make devnet              persistent local devnet (writes .env)"
	@echo "make build               build every component"
	@echo "make test                run every component's tests"
	@echo "make clean               remove build artifacts"

address:
	@if [ -z "$(JUST)" ]; then \
	  echo "just not found. Install it (brew install just) or run:"; \
	  echo "  export PATH=\"$(ROOT).tools/bin:\$$PATH\""; \
	  exit 1; \
	fi
	@cd "$(ROOT)" && "$(JUST)" -f off-chain/Justfile devnet-address $(ADA)

balance:
	@if [ -z "$(ADDRESS)" ]; then echo "usage: make balance ADDRESS=addr_test1…"; exit 1; fi
	@cd "$(ROOT)" && "$(JUST)" -f off-chain/Justfile address-balance $(ADDRESS)

whitelists-backup:
	@if [ -z "$(FILE)" ]; then echo "usage: make whitelists-backup FILE=lists.tar.gz"; exit 1; fi
	@if [ ! -d "$(ROOT)$(WHITELISTS)" ]; then echo "no lists at $(WHITELISTS)"; exit 1; fi
	@tar -czf "$(FILE)" -C "$(ROOT)$(WHITELISTS)" .
	@echo "archived $$(ls -1 $(ROOT)$(WHITELISTS) | wc -l | tr -d ' ') list(s) into $(FILE)"

whitelists-restore:
	@if [ -z "$(FILE)" ]; then echo "usage: make whitelists-restore FILE=lists.tar.gz"; exit 1; fi
	@mkdir -p "$(ROOT)$(WHITELISTS)"
	@tar -xzf "$(FILE)" -C "$(ROOT)$(WHITELISTS)"
	@echo "restored into $(WHITELISTS): $$(ls -1 $(ROOT)$(WHITELISTS) | wc -l | tr -d ' ') list(s)"

dev:
	@cd "$(ROOT)" && "$(JUST)" -f frontend/Justfile dev

devnet:
	@cd "$(ROOT)" && "$(JUST)" -f devnet/Justfile dev

build:
	@cd "$(ROOT)" && "$(JUST)" build

test:
	@cd "$(ROOT)" && "$(JUST)" test

clean:
	@cd "$(ROOT)" && "$(JUST)" clean
