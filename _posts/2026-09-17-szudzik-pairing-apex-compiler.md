---
tags: Math
---

# Interning Source Positions with Szudzik Pairing in the Apex Compiler

Previously at Salesforce, 2013-2018, I was leading a rewrite of Apex. Apex is Salesforce's DSL for the platform. At one point, I was trying to improve the memory heap. Salesforce ran (and may still run) as one monolithic Java application shared across every customer org, so a large org compiling lots of Apex competed for memory with everything else running in that same JVM, other orgs' compiles included. Circa 2014, I spent some time improving performance and memory, shaving a few percent here and there through all sorts of odd optimizations. This one was my favorite.

## The problem

Every AST node and token carried a source location, a `(row, col)` pair, used for error messages and tooling. Each of those pairs was its own heap-allocated object, so the compiler was holding many structurally identical `(row, col)` pairs as separate instances.

## The idea

I was thinking about how to intern these pairs, and I had a face-palm moment realizing the integers and rationals have the same cardinality. The catch is that the normal proof you used in math class is suboptimal for interning. I ended up coming across an efficient way to compact them in Szudzik's [elegant pairing paper](http://szudzik.com/ElegantPairing.pdf).

## What I built

Row and column numbers are almost always small, well under `Short.MAX_VALUE`. Szudzik's function takes two numbers below some bound and packs them into one result below roughly that bound squared. A `short` squared still fits in an `int`, so pairing two shorts with Szudzik gives back a single packed `int`, with no information lost.

That packed int became the cache key:

```java
public Location intern(final int x, final int y) {
    if (x < 0 || x > Short.MAX_VALUE || y < 0 || y > Short.MAX_VALUE) {
        return new Location(x, y);
    }
    final int key = szudzik(x, y);
    return cache.get(key, () -> new Location(x, y));
}
```

A hit returns the cached value without constructing anything new. That's the actual source of the memory saving: not the pairing math by itself, but the packed int making a lookup cheap enough to skip allocating on every call.

## Result

I measured it with YourKit heap snapshots on a real compile workload: on a 500 MB-1 GB compiler heap, this saved about 5-10 MB, something like 210k-420k duplicate `Pair` instances eliminated. Modest in percentage terms (half a percent to two percent), but it was one of several optimizations in that range.

## Coming back to it

I was thinking about this again recently and got curious what the pairing function looks like past two dimensions, so I worked it out: [Generalizing the Szudzik Pairing Function to $d$ Dimensions](/2026/09/17/generalizing-szudzik-pairing-nd.html).
