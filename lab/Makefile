# The lab's workshop: how the robots learn, step by step. Needs a C compiler, Node and, for the second opinion, Python with MuJoCo.
#
#   make -C lab book train        # write practice sessions, learn from them for as long as you like
#   make -C lab exam second       # balls nobody has seen, in our simulator and in MuJoCo
#   make -C lab page              # networks and simulator for the game
RUN ?= run
NET ?= $(RUN)/last.bin
SESSIONS ?= 3072
PYTHON ?= python3
CORES := $(shell getconf _NPROCESSORS_ONLN)
CFLAGS := -O3 -ffast-math -march=native -Wall -Wno-unused-function -I. -DWIDE=8 -DSWEEPS=24
ifeq ($(shell uname),Darwin)
BLAS := -DACCELERATE_NEW_LAPACK -framework Accelerate
else
BLAS := -DBLAS -lopenblas -lm -lpthread
endif
WASM := --target=wasm32 -O3 -ffast-math -mbulk-memory -fvisibility=hidden -nostdlib -Wall -Wno-unused-function -I. -Wl,--no-entry,--export-dynamic,--strip-all,-z,stack-size=262144

all: $(RUN)/train
$(RUN)/train: train.c task.h net.h sim.h model.h
	mkdir -p $(RUN) && $(CC) $(CFLAGS) -o $@ train.c $(BLAS)
book: # ten seconds of practice each, seeds from zero
	mkdir -p $(RUN) && node coach.mjs $(RUN)/book.bin $(SESSIONS) 0
train: $(RUN)/train
	$(RUN)/train book=$(RUN)/book.bin out=$(RUN) threads=$(CORES) iterations=20000 save=250 sigma=0.4 entropy=0.001
exam: $(RUN)/train # one skill at a time, seeds that no book has used
	for k in pass set spike serve; do node coach.mjs $(RUN)/$$k.bin 1024 900000 $$k && $(RUN)/train book=$(RUN)/$$k.bin from=$(NET) exam=1 threads=$(CORES) | grep $$k; done
second:
	for k in pass set spike serve; do $(PYTHON) second.py $(RUN)/$$k.bin $(NET) $(CORES) | grep "MuJoCo\|$$k"; done
check: # one step of our simulator next to one step of MuJoCo
	$(PYTHON) check.py
page: # NETS="a.bin b.bin": the stages to show, youngest first
	$(PYTHON) pack.py nets.bin $(NETS)
	clang $(WASM) -msimd128 -DWIDE=4 -o live.wasm live.c && clang $(WASM) -o plain.wasm live.c
.PHONY: all book train exam second check page
