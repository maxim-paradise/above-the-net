# The lab's workshop: how the robots learn, step by step. Needs clang, Node, Python with numpy and, for the second opinion, MuJoCo.
#
#   make -C lab book train        # write practice sessions, learn from them for as long as you like
#   make -C lab rallies train     # when rallies work a little: add sessions from them, and go on
#   make -C lab exam second       # balls nobody has seen, in our simulator and in MuJoCo
#   make -C lab wasm              # the simulator for the browser
#   make -C lab release NETS="run/000400.bin run/last.bin"   # examine the stages and put them on the page
RUN ?= run
NET ?= $(RUN)/last.bin
SESSIONS ?= 6144
PYTHON ?= python3
CLANG ?= clang
CC := $(CLANG) # vectors of eight are written the way only clang knows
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
rallies: # what happens between six robots, half as many sessions again
	$(PYTHON) pack.py $(RUN)/now.bin $(NET) && node rallies.mjs $(RUN)/more.bin $(RUN)/now.bin 3072 100000 $(RUN)/book.bin && mv $(RUN)/more.bin $(RUN)/book.bin
train: $(RUN)/train
	$(RUN)/train book=$(RUN)/book.bin out=$(RUN) threads=$(CORES) iterations=20000 save=400 $(if $(wildcard $(NET)),from=$(NET)) sigma=0.4 entropy=0.001 kl=0.02 epochs=2
exam: $(RUN)/train # one skill at a time, seeds that no book has used
	for k in pass set spike serve; do node coach.mjs $(RUN)/$$k.bin 1024 900000 $$k && $(RUN)/train book=$(RUN)/$$k.bin from=$(NET) exam=1 threads=$(CORES) | grep $$k; done
second:
	for k in pass set spike serve; do $(PYTHON) second.py $(RUN)/$$k.bin $(NET) $(CORES) | grep "MuJoCo\|$$k"; done | tee $(RUN)/second.txt
check: # one step of our simulator next to one step of MuJoCo
	$(PYTHON) check.py
wasm: # needs a clang that knows wasm32, and wasm-ld
	$(CLANG) $(WASM) -msimd128 -DWIDE=4 -o live.wasm live.c && $(CLANG) $(WASM) -o plain.wasm live.c
release: # NETS: the stages to show, youngest first
	$(PYTHON) release.py --threads $(CORES) $(if $(wildcard $(RUN)/second.txt),--second $(RUN)/second.txt) $(NETS)
.PHONY: all book rallies train exam second check wasm release
