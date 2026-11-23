# Commands for working on shipwise itself. `make help` lists them. Other repos don't need this:
# they run the published image (README, "Install").
#
#   make run REPO=~/code/my-app     try the image you just built on another repo

REPO ?= $(CURDIR)
PORT ?= 4317
IMAGE ?= shipwise:dev
CLAUDE ?= $(or $(CLAUDE_CONFIG_DIR),$(HOME)/.claude)
# Claude Code's sessions, skills and plugins, read-only, for the folders that exist (Docker
# would create a missing one, owned by root)
CLAUDE_MOUNTS = $(foreach dir,projects skills plugins/cache,$(if $(wildcard $(CLAUDE)/$(dir)),-v "$(CLAUDE)/$(dir):/claude/$(dir):ro"))

.DEFAULT_GOAL := help
.PHONY: help install build check image run run-init local

help: ## List the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{ printf "  make %-9s %s\n", $$1, $$2 }'

node_modules: package.json package-lock.json
	npm install
	@touch node_modules

install: node_modules ## Install the dev dependencies

build: node_modules ## Build the page into ui/dist/ (commit the result)
	npm run build:ui

check: node_modules ## Typecheck, check JSDoc and run the tests
	npm run check

image: build ## Build the image as shipwise:dev
	docker build --build-arg IMAGE=$(IMAGE) -t $(IMAGE) .

run: image ## Run the dev image on REPO, the way the README's docker command does
	cd $(REPO) && docker run --rm -it -p 127.0.0.1:$(PORT):$(PORT) --user "$$(id -u):$$(id -g)" \
	  -v "$$PWD:$$PWD" -w "$$PWD" \
	  $(CLAUDE_MOUNTS) $(IMAGE) ui --port $(PORT)

run-init: image ## Run the dev image's init on REPO
	cd $(REPO) && docker run --rm --user "$$(id -u):$$(id -g)" -v "$$PWD:$$PWD" -w "$$PWD" $(IMAGE) init

local: build ## Run this checkout on REPO, on Node, as npx would (sets it up the first time)
	cd $(REPO) && node $(CURDIR)/bin/shipwise.js --port $(PORT)
