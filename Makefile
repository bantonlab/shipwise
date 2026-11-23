# Commands for working on shipwise itself. `make help` lists them. Other repos don't need this:
# they run `npx github:bantonlab/shipwise` (README, "Quick start").
#
#   make dev REPO=~/code/my-app     work on the page with hot reload, against that repo
#   make local REPO=~/code/my-app   run this checkout on that repo, as npx would

REPO ?= $(CURDIR)
PORT ?= 4317

.DEFAULT_GOAL := help
.PHONY: help install dev build check local

help: ## List the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{ printf "  make %-8s %s\n", $$1, $$2 }'

node_modules: package.json package-lock.json
	npm install
	@touch node_modules

install: node_modules ## Install the dev dependencies

dev: node_modules ## Work on the page with hot reload, on REPO (http://127.0.0.1:5173)
	node scripts/dev.js $(REPO)

build: node_modules ## Build the page into ui/dist/ (commit the result)
	npm run build:ui

check: node_modules ## Typecheck, check JSDoc and run the tests
	npm run check

local: build ## Run this checkout on REPO, as npx would (sets it up the first time)
	cd $(REPO) && node $(CURDIR)/bin/shipwise.js --port $(PORT)
