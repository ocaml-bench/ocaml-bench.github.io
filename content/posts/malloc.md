---
title: Does the choice of malloc matter for OCaml/OxCaml?
date: 2026-12-17
synopsis: We ran our macro-benchmark suite on OCaml 5.5.1 and OxCaml with seven malloc configurations.
tags: [malloc, glibc, jemalloc, tcmalloc, mimalloc, oxcaml]
---

> We used Claude (Anthropic's AI assistant) to help run experiments and test hypotheses, and to generate the tables and code snippets. We checked the results ourselves, and the analysis and text are our own.

## Table of contents

- [The fix](#the-fix)
- [The averages](#the-averages)
- [The sensitive benchmarks](#the-sensitive-benchmarks)
- [Why it happens](#why-it-happens)
  - [A cliff, not a constant](#a-cliff-not-a-constant)
- [How to tune/swap the `malloc` implementation](#how-to-tuneswap-the-malloc-implementation)
  - [Setting the glibc thresholds](#setting-the-glibc-thresholds)
  - [Using a different allocator](#using-a-different-allocator)
  - [How to check the allocator](#how-to-check-the-allocator)
- [Method](#method)
- [Open questions](#open-questions)

OCaml does most of its allocation through its GC, but some allocation still goes through `malloc`, for instance, through [Bigarrays](https://github.com/ocaml/ocaml/blob/46e1c324fb9e9f21f52c9cc3399020f7ef8b9b91/runtime/bigarray.c#L242), C libraries that call `malloc` themselves (such as GMP or zlib) and, since OCaml 5, when allocating [blocks larger than 128 words](https://github.com/ocaml/ocaml/blob/46e1c324fb9e9f21f52c9cc3399020f7ef8b9b91/runtime/shared_heap.c#L481).

We noticed a particularly interesting `malloc`-related regression while benchmarking [#14571](https://github.com/ocaml/ocaml/pull/14571), which changes how minor GCs work. One of our [macro-benchmarks](https://github.com/ocaml-bench/macro-benches), [owl](https://github.com/ocaml-bench/macro-benches/blob/master/benchmarks/owl/owl_gc.ml), got about 30% slower with the changes in the PR.

The changes seem to influence the order in which the runtime frees large blocks, and with glibc's default settings we observed a big increase in page faults. Because that particular benchmark involves allocating Bigarrays, we played around with some of glibc's thresholds (mmap and trim) alongside doing a sweep of different GC parameters. Interestingly, increasing the thresholds made the regression disappear across the sweep.

That experiment made us wonder how much the choice of allocator matters for OCaml programs in general. So we reran our full macro-benchmark suite on OCaml 5.5.1 and OxCaml with seven allocator configurations:

- glibc with its defaults;
- glibc with the two thresholds raised (glibc_tuned);
- jemalloc;
- tcmalloc from gperftools (tcmalloc-gperf);
- Google's newer tcmalloc, with its default 8 KiB pages (tcmalloc-new) and with 32 KiB pages (tcmalloc-new-32);
- mimalloc.

Below we talk more about our experiment, what we found, and how to tune glibc and swap allocators so that people can try to obtain similar results to ours.

## The fix

If your OCaml program allocates large blocks through `malloc`, setting two glibc environment variables may make it noticeably faster:

```bash
# note the trailing underscores
MALLOC_MMAP_THRESHOLD_=33554432 MALLOC_TRIM_THRESHOLD_=67108864 ./my_program
```

This raises glibc's mmap threshold to 32 MiB and its trim threshold to 64 MiB. Make sure to set both, since setting only one can actually degrade performance, for reasons we explain [below](#why-it-happens).

In our benchmark suite, these were the three benchmarks most affected (OCaml 5.5.1):

| benchmark | glibc defaults | thresholds set |
|---|---|---|
| `zarith_pi_default` | 20.5 s, 9.34M page faults | 15.6 s (-24%), 67K page faults |
| `owl_gc_default` | 16.0 s, 2.35M page faults | 14.8 s (-7%), 45K page faults |
| `devkit_gzip` | 2.95 s, 343K page faults | 2.71 s (-8%), 3K page faults |

Across all 94 benchmarks, peak memory went up by only 0.5% on average. We also tried four alternative allocators (jemalloc, two versions of tcmalloc and mimalloc). None of them was much faster than tuned glibc, and they used about 4-13% more memory.

While setting the thresholds sounds like a no-brainer, there's still one caveat. With a higher trim threshold, glibc gives freed memory back to the OS less often, so a long-running program with the thresholds set may keep a higher RSS overall, and our peak-RSS numbers would not show that. If that matters for your program, one solution is to use the thresholds but call glibc's [`malloc_trim(0)`](https://man7.org/linux/man-pages/man3/malloc_trim.3.html) (through a small C stub) at points where the program is idle, which would give free memory back to the OS on demand.

## The averages

For most programs, changing the allocator had little impact on performance. The table below compares each configuration with glibc's defaults on the same compiler, as a geometric mean over all 94 benchmarks (negative is better). The "without zarith" columns leave out the five zarith_pi benchmarks, which are the benchmarks most affected by the allocator and have a larger influence on the geomeans. We describe the setup for the whole experiment in the [Method](#method) section.

| allocator        | wall, OCaml | wall, OxCaml | wall without zarith, OCaml | wall without zarith, OxCaml | peak RSS, OCaml | peak RSS, OxCaml |
|------------------|-------|-------|-------|-------|--------|--------|
| glibc_tuned      | -1.8% | -1.2% | -0.6% | -0.2% | +0.6%  | +0.5%  |
| jemalloc         | -1.4% | +0.1% | -0.3% | +1.0% | +4.8%  | +6.1%  |
| tcmalloc-gperf   | -2.1% | -1.5% | -0.8% | -0.5% | +12.8% | +10.5% |
| tcmalloc-new     | -1.3% | -0.4% | 0.0%  | +0.5% | +9.5%  | +8.0%  |
| tcmalloc-new-32  | -1.4% | -0.8% | -0.1% | +0.1% | +9.7%  | +8.8%  |
| mimalloc         | -1.6% | -0.7% | -0.3% | +0.3% | +5.7%  | +3.7%  |

As shown in the table, over all benchmarks, every configuration is within about 2% of glibc's defaults, and without zarith, everything is within about 1%. The differences are very small, but still mostly above noise, which was around 0.3% (see [Method](#method)).

The alternative allocators all use more memory. jemalloc and mimalloc use 4-6% more, tcmalloc-new uses 8-10% more, and tcmalloc-gperf uses 10-13% more. With tcmalloc-gperf, devkit_gzip goes from 16 MB to 40 MB, and test_decompress_default from 1.43 GB to 1.67 GB.

On OCaml, tcmalloc-gperf is 2.1% faster than glibc's defaults and tcmalloc-new is 1.3% faster, so the two implementations are quite close in wall time. tcmalloc-new uses less memory (+9.5% vs +12.8%), but adds a small delay (about 40 ms) at startup, which shows up in very short benchmarks. We didn't see a meaningful difference between using it with 8 KiB or 32 KiB pages.

So, tuning glibc seems to be the best option for our benchmarks, since it is about as fast as the best alternative allocator and uses almost no extra memory (+0.5% peak RSS).

jemalloc on OxCaml is the only configuration that is slower than glibc's defaults on average (+0.1%, or +1.0% without zarith).

Finally, the allocator does not change how the two compilers compare. Under every configuration, OxCaml takes 15-16% less wall time than OCaml on average. We will revisit both jemalloc on OxCaml and the difference between OCaml and OxCaml in the [open questions](#open-questions).

## The sensitive benchmarks

As seen earlier, three benchmarks were particularly sensitive to changing the allocator: zarith_pi, owl and devkit_gzip. We checked, and all three repeatedly allocate and free blocks that go through `malloc`, with zarith using big integers (custom blocks above 128 words, plus GMP's own buffers), owl exercising Bigarrays, and devkit_gzip using zlib's buffers.

The table below shows the results at their default input sizes, comparing each configuration with glibc's default thresholds on the same compiler:

| benchmark           | compiler | glibc defaults       | glibc_tuned                 | best alternative     | worst alternative |
|---------------------|----------|----------------------|-----------------------------|----------------------|-------------------|
| `zarith_pi_default` | OCaml    | 20.5 s, 9.34M faults | 15.6 s (-23.8%), 67K faults | -23.9% (tcmalloc-gperf)  | -21.6% (jemalloc) |
| `zarith_pi_default` | OxCaml   | 16.0 s, 4.27M faults | 13.7 s (-14.2%), 55K faults | -14.6% (tcmalloc-gperf)  | -11.2% (jemalloc) |
| `owl_gc_default`    | OCaml    | 16.0 s, 2.35M faults | 14.8 s (-7.2%), 45K faults  | -7.5% (most)          | -7.4% (tcmalloc-new) |
| `owl_gc_default`    | OxCaml   | 14.7 s, 382K faults  | 14.5 s (-1.5%), 44K faults  | -1.3% (tcmalloc-gperf)   | +16.2% (jemalloc) |
| `devkit_gzip`       | OCaml    | 2.95 s, 343K faults  | 2.71 s (-8.2%), 3K faults   | -9.7% (tcmalloc-gperf)   | -2.6% (jemalloc)  |
| `devkit_gzip`       | OxCaml   | 2.80 s, 167K faults  | 2.66 s (-5.1%), 5K faults   | -6.0% (tcmalloc-gperf)   | +1.5% (jemalloc)  |

Here, we found a different story than when we looked over all benchmarks. Not only was every configuration faster than glibc's defaults for these programs (except for jemalloc on OxCaml, which was slower on owl and devkit_gzip), but tuning glibc also cut page faults by about 10x to 140x with no change in peak RSS. Meanwhile, the best alternative allocator gained at most 1.5% more than tuned glibc.

Another interesting result was that the largest zarith benchmark, zarith_pi_huge, showed how big the gap can get on a longer run. The longer run even changed how the two compilers compare. With glibc's defaults, OxCaml was 12% slower than OCaml, and with tuned glibc it was 4% faster.

| `zarith_pi_huge` | glibc defaults          | glibc_tuned            |
|------------------|-------------------------|------------------------|
| OCaml            | 434 s, 165M faults      | 353 s, 137K faults     |
| OxCaml           | 486 s, 301M faults      | 339 s, 139K faults     |

## Why it happens

glibc gives memory back to the OS in two ways, each controlled by a threshold in [mallopt(3)](https://man7.org/linux/man-pages/man3/mallopt.3.html):

- `M_MMAP_THRESHOLD`: all allocations larger than this get their own memory mapping (`mmap`), and that mapping is given back to the OS (`munmap`) as soon as the block is freed. The default is 128 KiB.
- `M_TRIM_THRESHOLD`: when the free memory at the top of the heap is larger than this, glibc gives it back to the OS. The default is also 128 KiB.

The problem happens when a program needs that memory again. When memory is returned, the next time the program touches those pages, each one causes a page fault, and the kernel has to provide a fresh, zeroed page. A program that keeps allocating and freeing large blocks can pay this cost repeatedly, which is what the page-fault counts in the tables showed.

To reduce faults, glibc adjusts both thresholds dynamically. When a block that was `mmap`ed is freed, it raises the mmap threshold to that block's size (up to 32 MiB on 64-bit systems) and sets the trim threshold to twice that. While this dynamic adjustment helps, it was clearly not enough for the sensitive benchmarks in our suite. Furthermore, we found that setting either threshold by hand turns this adjustment off for both, which is why setting only one can make things worse (the other stays at its 128 KiB default).

To find good values, we wrote a [synthetic micro-benchmark](https://github.com/ocaml-bench/micro-benches/blob/master/simple/simple-tests/large_alloc_churn.ml) that allocates and drops Bigarrays and large blocks in a loop, similar to owl, and tried different thresholds using the environment variables below:

| `MALLOC_MMAP_THRESHOLD_` / `MALLOC_TRIM_THRESHOLD_` | Wall time | Page faults | Peak RSS |
|---|---|---|---|
| not set (glibc default) | 15.46 s | 2.13M | 85 MB |
| 256 KiB / 512 KiB | 31.20 s | 34.9M | 84 MB |
| 2 MiB / 4 MiB | 15.28 s | 1.85M | 85 MB |
| 8 MiB / 16 MiB | 14.16 s | 59K | 85 MB |
| 32 MiB / 64 MiB | 14.14 s | 21K | 85 MB |
| only mmap, 32 MiB | 15.84 s | 2.80M | 85 MB |
| only trim, 64 MiB | 16.16 s | 3.67M | 87 MB |

We ran it on OCaml 5.5.1 with 2.5M iterations, taking the median of 5 runs pinned to one core. Setting 32/64 MiB through `GLIBC_TUNABLES` or `mallopt` gave the same result (14.17 s and 14.18 s).

Page faults kept decreasing as we raised the mmap threshold, up to the largest value glibc accepts (32 MiB), with the trim threshold set at twice that (64 MiB) to keep glibc's ratio. We saw that thresholds that are too low are even worse than the defaults (256 KiB/512 KiB doubles the run time), most likely because of the missing dynamic adjustment. Again, setting only one of them was slightly worse than the defaults (2-5%).

### A cliff, not a constant

Whether a program pays this cost depends on whether its allocation pattern crosses the thresholds, so small changes (to the program or to the runtime) can have large effects, as we saw with owl.

When we measured [#14571](https://github.com/ocaml/ocaml/pull/14571), owl ran OpenBLAS on 16 threads with 500x500 matrices. We have since changed it to run on a single thread with 400x400 matrices. With the current configuration, the gap on wall time between tuned and default glibc is about 7% on OCaml 5.5.1. With the old configuration of owl on the latest trunk (which now includes #14571), the gap is about 17%. In the #14571 experiment itself, the PR's change to the order in which the runtime frees large blocks was enough to push owl over the cliff, and so was changing the GC parameters. So a program that gains little from tuning glibc today can still fall off the cliff after a change to the program or to the runtime, if it keeps using glibc's default thresholds.

## How to tune/swap the `malloc` implementation

### Setting the glibc thresholds

There are three ways to set the thresholds, and all three gave the same results in our tests.

With environment variables:

```bash
# note the trailing underscores
MALLOC_MMAP_THRESHOLD_=33554432 MALLOC_TRIM_THRESHOLD_=67108864 ./my_program
```

With glibc tunables:

```bash
GLIBC_TUNABLES=glibc.malloc.mmap_threshold=33554432:glibc.malloc.trim_threshold=67108864 ./my_program
```

From the program itself, with a C stub that runs before `main`:

```c
#include <malloc.h>
__attribute__((constructor)) static void tune_malloc(void) {
  mallopt(M_MMAP_THRESHOLD, 32 << 20);
  mallopt(M_TRIM_THRESHOLD, 64 << 20);
}
```

Add the stub to the executable itself, with `(foreign_stubs (language c) (names tune_malloc))` in its dune stanza. If you put it in a library, the linker drops it silently because nothing calls it (that happens even with `-linkall`).

### Using a different allocator

On most Linux distributions, `malloc` calls go through glibc's implementation (often called `ptmalloc`), which is a general-purpose allocator tuned to work reasonably well for most programs. The alternatives we tried were:

- [jemalloc](https://github.com/jemalloc/jemalloc) (5.3.0), from FreeBSD ([design](https://people.freebsd.org/~jasone/jemalloc/bsdcan2006/jemalloc.pdf));
- [tcmalloc-gperf](https://github.com/gperftools/gperftools) (gperftools 2.18.1, tcmalloc_minimal), the original tcmalloc, which started at Google and is now maintained separately from Google's newer implementation ([design](https://gperftools.github.io/gperftools/tcmalloc.html));
- [tcmalloc-new](https://github.com/google/tcmalloc) (built from [source](https://github.com/google/tcmalloc/commit/32b8883e12c4a9f4e80178b4e3d02b2bdec182b3)), Google's newer implementation ([paper](https://www.usenix.org/conference/osdi21/presentation/hunter));
- [mimalloc](https://github.com/microsoft/mimalloc) (3.2.8), from Microsoft Research ([paper](https://www.microsoft.com/en-us/research/publication/mimalloc-free-list-sharding-in-action/)).

All except tcmalloc-new are packaged by most distributions. On Ubuntu 26.04 (which is what we used) you can install them with:

```bash
sudo apt install libjemalloc2 libtcmalloc-minimal4t64 libmimalloc3
```

tcmalloc-new is not packaged, and it is meant to be linked into programs built with Bazel (see their [quickstart](https://github.com/google/tcmalloc/blob/master/docs/quickstart.md)). To get a library we could load like the others, we added a small Bazel target that builds it as a shared library. The script is in this [gist](https://gist.github.com/udesou/79bb5851beec7796e4c18d716c4d7e65).

#### At runtime

With `LD_PRELOAD`, the dynamic linker loads the allocator before anything else, so its `malloc` and `free` replace glibc's:

```bash
LD_PRELOAD=<path-to-library>/libjemalloc.so.2 ./my_program
```

You don't need to rebuild anything, and `dpkg -L libjemalloc2` shows the `<path-to-library>`. Note that child processes also inherit `LD_PRELOAD`, which is useful for programs that start workers, but would not work if you want to change only one program in a pipeline.

tcmalloc-new also needs glibc to stop registering [`rseq`](https://lwn.net/Articles/1033957/) (restartable sequences), which each thread can register only once. Since version 2.35, glibc registers it when each thread starts, so tcmalloc finds it taken and falls back to per-thread caches. To let tcmalloc use it, run:

```bash
LD_PRELOAD=<path-to-library>/libtcmalloc.so GLIBC_TUNABLES=glibc.pthread.rseq=0 ./my_program
```

#### At build time

With dune, you can link the library into the executable:

```dune
(executable
 (name my_program)
 (link_flags (-ccopt -Wl,--no-as-needed -cclib -l:libjemalloc.so.2)))
```

`--no-as-needed` forces the linker to keep the library. Ubuntu's gcc uses `--as-needed` by default, and the OCaml runtime (the part that actually calls `malloc`) comes after the library in the link command, so without the flag the linker drops it and the program still uses glibc's `malloc`.

`-l:libjemalloc.so.2` names the exact file to link. `-ljemalloc` would need the unversioned `libjemalloc.so`, which on Ubuntu only comes with `libjemalloc-dev`.

### How to check the allocator

To check which allocator is being used, run:

```bash
# linked in: the allocator should appear in the binary's dependencies
ldd ./my_program | grep malloc

# either way: which library actually serves malloc
# (prefix with LD_PRELOAD=... if that's how you load it)
LD_DEBUG=bindings ./my_program 2>&1 | grep "symbol \`malloc'" | head -1
```

You should see something like:

```text
binding file /usr/lib/x86_64-linux-gnu/libc.so.6 [0] to /usr/lib/x86_64-linux-gnu/libjemalloc.so.2 [0]: normal symbol `malloc' [GLIBC_2.2.5]
```

If the line ends in `libc.so.6` instead, the program is still using glibc's `malloc`. A statically linked program won't print anything, since there is no dynamic linking to report (and `LD_PRELOAD` has no effect on it).

## Method

We ran 94 benchmarks from our [macro-benchmark suite](https://github.com/ocaml-bench/macro-benches/tree/da09409). They are real-world OCaml programs, most with several input sizes, that exercise different parts of the runtime, e.g. effects, custom blocks with finalizers, ephemerons and Bigarrays.

We used two compilers, OCaml 5.5.1 (46e1c324) and OxCaml (cea87b5), each with the seven allocator configurations listed in the introduction. The allocators were loaded with `LD_PRELOAD`, glibc_tuned set the thresholds with the environment variables from [The fix](#the-fix), and the two tcmalloc-new configurations also set `GLIBC_TUNABLES=glibc.pthread.rseq=0`.

Everything ran on our benchmark machine, an AMD Ryzen 9 9950X (16 cores) with 64 GB of RAM, running Ubuntu 26.04 and glibc 2.43. Each benchmark was pinned to one core, with [olly](https://github.com/tarides/runtime_events_tools) and perf collecting metrics on other cores. The exception was infer, our only multi-domain benchmark, which runs on several cores.

We ran each benchmark 5 times per configuration and report the median. Run-to-run noise was small. The median coefficient of variation of wall time was 0.3%, and 1.2% at the 90th percentile. The full results are in this [dashboard](https://ocaml-bench.github.io/dashboards/malloc/).

## Open questions

It's important to note that our results depend on the scope of our experiments. We ran everything on one x86-64 Linux machine, almost all of the benchmarks use a single domain, and for memory we only measured peak RSS. Keep that in mind when reading the conclusions throughout the post.

**(1) `malloc` and multiple domains**

infer is the only multi-domain benchmark in our suite, and the choice of allocator made no difference to it. Programs that call `malloc` heavily from several domains, for example through C bindings or Bigarrays, may behave differently. For instance, [this post](https://dial9-rs.github.io/blog/allocator-contention-in-a-tokio-service/) describes a Rust service where memory allocated on one thread and freed on another made threads contend on glibc's locks. Switching to jemalloc halved their (de)serialization time. Tuning the thresholds would not help with this kind of problem, so this is where the alternative allocators could pay off.

**(2) OxCaml vs OCaml**

As we saw, the allocator does not explain why OxCaml is faster. OxCaml has optimizations such as flambda2 turned on by default, and it allocates major heap pools in batches. Together with the two compilers' different default GC parameters, that could explain the difference in performance. The GC parameters may also explain why, with glibc's default thresholds, OxCaml causes far fewer page faults than OCaml in owl, devkit_gzip and zarith_pi_default, but more in the larger zarith runs. Breaking that difference down requires a different experiment.

**(3) jemalloc on OxCaml**

jemalloc on OxCaml was the only configuration that was noticeably slower than glibc's defaults. owl_gc_default ran 16% slower, with ten times more page faults. The extra page faults and system time suggest that jemalloc keeps returning freed memory to the OS, and the program then has to fault it back in.

jemalloc returns memory in two steps. Freed pages first become "dirty", and after a delay they are released to the OS, becoming "muzzy" and eventually being fully discarded. Disabling the last step with `MALLOC_CONF=muzzy_decay_ms:-1` removes the regression without increasing peak RSS. In separate runs from our original experiment, page faults went from 3.9M down to 44K, and the benchmark was slightly faster than with glibc's defaults. Changing the dirty delay or enabling background threads made no significant difference. We don't know yet why only this setting works, or why only OxCaml is affected. On OCaml, jemalloc performs like tuned glibc on owl_gc_default.

**(4) Should the runtime set the thresholds?**

Most users will never know these thresholds exist. The runtime could set them itself, for instance with `mallopt`. That would help programs like the ones above, but it would change memory behaviour for every OCaml program, including the long-running ones mentioned in the caveat in [The fix](#the-fix). It would be good to hear from the community about this possibility.

And if you have programs that rely on Bigarrays or allocate large blocks, we'd like to hear whether tuning glibc makes any difference. Please get in touch if you'd like them to be included in our benchmarks.
