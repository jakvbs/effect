import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Route, Router } from "effect/ui"

const makeRoutes = () =>
  Route.union(
    {
      Home: Route.make("/"),
      NewPerson: Route.make("/people/new"),
      Person: Route.make("/people/:id", {
        params: { id: Schema.Number },
        search: { tab: Schema.optional(Schema.String) }
      }),
      PersonBySlug: Route.make("/people/:slug", {
        params: { slug: Schema.String }
      }),
      Search: Route.make("/search", {
        search: { q: Schema.String, page: Schema.optional(Schema.Number) }
      }),
      Files: Route.make("/files/*"),
      NotFound: Route.make("/*")
    },
    Route.redirect(
      "/old/:id",
      (params) => ({
        _tag: "Person",
        params: { id: Number(params.id) },
        search: {}
      })
    )
  )

const parse = (routes: Route.AnyUnion, url: string): any => Option.getOrUndefined(routes.parse(url))

describe("Route", () => {
  it("ranks a static segment above a param, whatever the order", () => {
    const routes = makeRoutes()
    assert.deepStrictEqual(parse(routes, "/people/new"), {
      _tag: "NewPerson",
      params: {},
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/people/1"), {
      _tag: "Person",
      params: { id: 1 },
      search: {}
    })
    const reordered = Route.union({
      Person: Route.make("/people/:id", { params: { id: Schema.String } }),
      NewPerson: Route.make("/people/new")
    })
    assert.strictEqual(parse(reordered, "/people/new")?._tag, "NewPerson")
  })

  it("falls through when a path param fails to decode", () => {
    assert.deepStrictEqual(parse(makeRoutes(), "/people/ada"), {
      _tag: "PersonBySlug",
      params: { slug: "ada" },
      search: {}
    })
  })

  it("makes a required search field that fails to decode a 404, without falling through", () => {
    const routes = makeRoutes()
    assert.deepStrictEqual(parse(routes, "/search?q=a+b&page=2"), {
      _tag: "Search",
      params: {},
      search: { q: "a b", page: 2 }
    })
    assert.strictEqual(parse(routes, "/search")?._tag, "NotFound")
    assert.strictEqual(parse(routes, "/search?q=a&q=b")?._tag, "NotFound")
  })

  it("treats an optional field that fails to decode as absent, and names it", () => {
    const routes = makeRoutes()
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/search?q=a&page=x")),
      {
        route: { _tag: "Search", params: {}, search: { q: "a" } },
        redirected: false,
        notFound: false,
        invalid: ["page"]
      }
    )
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/people/1?tab=a&tab=b")),
      {
        route: { _tag: "Person", params: { id: 1 }, search: {} },
        redirected: false,
        notFound: false,
        invalid: ["tab"]
      }
    )
  })

  it("handles malformed query escapes per field", () => {
    let calls = 0
    const routes = Route.union({
      Search: Route.make("/search", {
        search: {
          q: Schema.String.pipe(
            Schema.withDecodingDefaultKey(Effect.sync(() => `default ${++calls}`))
          )
        }
      }),
      Required: Route.make("/req", { search: { q: Schema.String } }),
      NotFound: Route.make("/*")
    })
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/search?q%=1&q=ok&ref=%E0%A4")),
      {
        route: { _tag: "Search", params: {}, search: { q: "ok" } },
        redirected: false,
        notFound: false,
        invalid: []
      }
    )
    const before = calls
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/search?q=%")),
      {
        route: { _tag: "Search", params: {}, search: { q: `default ${before + 1}` } },
        redirected: false,
        notFound: false,
        invalid: ["q"]
      }
    )
    assert.strictEqual(calls, before + 1)
    assert.isTrue(Option.getOrThrow(routes.resolve("/req?q=%")).notFound)
  })

  it("decodes a lone value into an array field", () => {
    const routes = Route.union({
      Tags: Route.make("/", {
        search: { tag: Schema.optional(Schema.Array(Schema.String)) }
      })
    })
    const route = routes.Tags({ search: { tag: ["x"] } })
    assert.strictEqual(routes.print(route), "/?tag=x")
    assert.deepStrictEqual(parse(routes, "/?tag=x"), route)
    assert.deepStrictEqual(
      parse(routes, "/?tag=c&tag=a&tag=b").search,
      { tag: ["c", "a", "b"] }
    )
  })

  it("decodes, makes and leaves out a search field's decoding default", () => {
    const routes = Route.union({
      Search: Route.make("/search", {
        search: {
          q: Schema.optional(Schema.String),
          page: Schema.Number.pipe(
            Schema.withDecodingDefaultKey(Effect.succeed(1))
          ),
          sort: Schema.Literals(["name", "date"]).pipe(
            Schema.withDecodingDefaultKey(Effect.succeed("name" as const))
          )
        }
      })
    })
    const defaults: typeof routes.Type = {
      _tag: "Search",
      params: {},
      search: { page: 1, sort: "name" }
    }
    assert.deepStrictEqual(routes.make({ _tag: "Search" }), defaults)
    assert.deepStrictEqual(routes.Search(), defaults)
    assert.deepStrictEqual(parse(routes, "/search"), defaults)
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/search?page=abc")),
      {
        route: defaults,
        redirected: false,
        notFound: false,
        invalid: ["page"]
      }
    )
    assert.strictEqual(
      routes.print(routes.Search({ search: { q: "a" } })),
      "/search?q=a"
    )
    assert.strictEqual(
      routes.print(routes.Search({ search: { page: 2, sort: "date" } })),
      "/search?page=2&sort=date"
    )
  })

  it("evaluates a search field's decoding default for each URL", () => {
    let fallback = 1
    const routes = Route.union({
      Search: Route.make("/search", {
        search: {
          page: Schema.Number.pipe(
            Schema.withDecodingDefaultKey(Effect.sync(() => fallback))
          )
        }
      })
    })
    fallback = 2
    assert.strictEqual(
      Option.getOrThrow(routes.parse("/search")).search.page,
      2
    )
    fallback = 3
    assert.strictEqual(
      Option.getOrThrow(routes.parse("/search?page=abc")).search.page,
      3
    )
  })

  it("treats Object.prototype names as ordinary search keys", () => {
    const routes = makeRoutes()
    assert.strictEqual(parse(routes, "/?constructor=x")?._tag, "Home")
    assert.deepStrictEqual(
      parse(
        routes,
        "/search?q=a&constructor=x&__proto__=y&toString=z&toString=w"
      ),
      {
        _tag: "Search",
        params: {},
        search: { q: "a" }
      }
    )
    const keyed = Route.union({
      Page: Route.make("/", {
        search: { constructor: Schema.optional(Schema.String) }
      })
    })
    assert.deepStrictEqual(parse(keyed, "/?constructor=x"), {
      _tag: "Page",
      params: {},
      search: { constructor: "x" }
    })
  })

  it("matches the catch-all last, with the path as its rest param", () => {
    assert.deepStrictEqual(parse(makeRoutes(), "/a/b"), {
      _tag: "NotFound",
      params: { "*": "a/b" },
      search: {}
    })
    assert.deepStrictEqual(parse(makeRoutes(), "/files/a/b%20c"), {
      _tag: "Files",
      params: { "*": "a/b c" },
      search: {}
    })
  })

  it("strips a trailing slash, matches case-sensitively and ignores the hash", () => {
    const routes = makeRoutes()
    const resolved = Option.getOrThrow(routes.resolve("/people/1/"))
    assert.deepStrictEqual(resolved, {
      route: { _tag: "Person", params: { id: 1 }, search: {} },
      redirected: true,
      notFound: false,
      invalid: []
    })
    assert.strictEqual(parse(routes, "/people/1///")?._tag, "Person")
    const root = Option.getOrThrow(routes.resolve("///"))
    assert.strictEqual(root.route._tag, "Home")
    assert.isTrue(root.redirected)
    assert.strictEqual(parse(routes, "/People/1")?._tag, "NotFound")
    assert.strictEqual(parse(routes, "/people/1#bio")?._tag, "Person")
  })

  it("resolves redirects inside parse", () => {
    const routes = makeRoutes()
    assert.deepStrictEqual(Option.getOrThrow(routes.resolve("/old/3")), {
      route: { _tag: "Person", params: { id: 3 }, search: {} },
      redirected: true,
      notFound: false,
      invalid: []
    })
  })

  it("omits keys with malformed query values from redirect search data", () => {
    let seen: Readonly<Record<string, string | ReadonlyArray<string>>> | undefined
    const routes = Route.union(
      {
        Home: Route.make("/"),
        NotFound: Route.make("/*")
      },
      Route.redirect("/old", (_params, search) => {
        seen = search
        return { _tag: "Home", params: {}, search: {} }
      })
    )
    assert.isTrue(Option.getOrThrow(routes.resolve("/old?a=1&b=%&b=2&c=x&c=%")).redirected)
    assert.deepStrictEqual({ ...seen }, { a: "1" })
  })

  it("reports notFound when the URL resolves to the catch-all", () => {
    const routes = makeRoutes()
    assert.isFalse(Option.getOrThrow(routes.resolve("/people/1")).notFound)
    assert.isFalse(Option.getOrThrow(routes.resolve("/files/a")).notFound)
    assert.deepStrictEqual(Option.getOrThrow(routes.resolve("/a/b")), {
      route: { _tag: "NotFound", params: { "*": "a/b" }, search: {} },
      redirected: false,
      notFound: true,
      invalid: []
    })
    // A required search field that fails to decode falls back to the catch-all.
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/search?page=x")),
      {
        route: { _tag: "NotFound", params: { "*": "search" }, search: {} },
        redirected: false,
        notFound: true,
        invalid: []
      }
    )
    // A malformed path escape falls back to the catch-all with the raw segment.
    assert.deepStrictEqual(
      Option.getOrThrow(routes.resolve("/people/a%ZZ")),
      {
        route: { _tag: "NotFound", params: { "*": "people/a%ZZ" }, search: {} },
        redirected: false,
        notFound: true,
        invalid: []
      }
    )
    const noCatchAll = Route.union({ Home: Route.make("/") })
    assert.isFalse(Option.getOrThrow(noCatchAll.resolve("/")).notFound)
    assert.isTrue(Option.isNone(noCatchAll.resolve("/missing")))
  })

  it("prints through the same Schemas, with no trailing slash", () => {
    const routes = makeRoutes()
    assert.strictEqual(routes.print(routes.Home()), "/")
    assert.strictEqual(
      routes.print(
        routes.Person({ params: { id: 2 }, search: { tab: "x y+z~" } })
      ),
      "/people/2?tab=x+y%2Bz%7E"
    )
    assert.strictEqual(
      routes.print(routes.Search({ search: { q: "a&b", page: 3 } })),
      "/search?q=a%26b&page=3"
    )
    assert.strictEqual(
      routes.print(routes.Files({ params: { "*": "a/b c" } })),
      "/files/a/b%20c"
    )
    for (
      const url of [
        "/",
        "/people/2?tab=x+y%2Bz%7E",
        "/search?q=a%26b&page=3",
        "/files/a/b%20c"
      ]
    ) {
      assert.strictEqual(
        routes.print(Option.getOrThrow(routes.parse(url))),
        url
      )
    }
  })

  it("parses and prints under the base path", () => {
    const routes = makeRoutes()
    routes.setBase("/en")
    assert.strictEqual(routes.base(), "/en")
    assert.strictEqual(routes.print(routes.Home()), "/en")
    assert.strictEqual(routes.print(routes.NewPerson()), "/en/people/new")
    assert.strictEqual(
      routes.printPath(routes.Search({ search: { q: "x" } })),
      "/en/search"
    )
    assert.strictEqual(parse(routes, "/en/people/5")?._tag, "Person")
    assert.strictEqual(parse(routes, "/en")?._tag, "Home")
    assert.isUndefined(parse(routes, "/fr/people/5"))
  })

  it("keeps a trailing-slash base for Home and treats relative or URL bases as root", () => {
    const routes = makeRoutes()
    routes.setBase("/docs/")
    assert.strictEqual(routes.print(routes.Home()), "/docs/")
    assert.strictEqual(routes.print(routes.NewPerson()), "/docs/people/new")
    assert.isFalse(Option.getOrThrow(routes.resolve("/docs/")).redirected)
    assert.isTrue(Option.getOrThrow(routes.resolve("/docs")).redirected)

    for (const base of ["./", "https://cdn.example.com/static/"]) {
      routes.setBase(base)
      assert.strictEqual(routes.base(), "")
    }
  })

  it("parses and prints in the fragment with a # base", () => {
    const routes = makeRoutes()
    routes.setBase("#")
    assert.strictEqual(
      routes.print(routes.Person({ params: { id: 1 } })),
      "#/people/1"
    )
    assert.strictEqual(
      routes.printPath(routes.Search({ search: { q: "x" } })),
      "#/search"
    )
    assert.deepStrictEqual(parse(routes, "#/search?q=x"), {
      _tag: "Search",
      params: {},
      search: { q: "x" }
    })
    assert.strictEqual(parse(routes, "#")?._tag, "Home")
    assert.isUndefined(parse(routes, "/people/1"))
  })

  it("subsets a union for a section", () => {
    const routes = makeRoutes()
    const people = routes.subset(["NewPerson", "Person"])
    assert.strictEqual(
      people.print(people.Person({ params: { id: 1 } })),
      "/people/1"
    )
    assert.isUndefined(parse(people, "/"))
    assert.isUndefined((people as any).Home)
    assert.isTrue(routes.isAnyOf(["NewPerson", "Person"])(routes.NewPerson()))
  })

  it.effect("navigates from a wrapped frozen union and its subsets", () => {
    const routes = makeRoutes()
    const navigation = Router.navigable(Object.freeze(routes))
    const search = navigation.subset(["Search"])
    // Built before any Router Layer is provided.
    const push = navigation.Person.push({ params: { id: 1 } })
    const replace = search.Search.replace({ search: { q: "a" } })
    routes.setBase("/en")
    assert.strictEqual(
      search.Search.href({ search: { q: "a" } }),
      "/en/search?q=a"
    )
    const history = Router.memoryHistory("/en")
    return Effect.gen(function*() {
      yield* push.effect
      yield* replace.effect
      assert.deepStrictEqual(history.entries(), ["/en", "/en/search?q=a"])
    }).pipe(Effect.provide(Router.make({ routes, history })))
  })

  it("is a Schema of its route values", () => {
    const routes = makeRoutes()
    const decoded = Schema.decodeUnknownSync(routes)({
      _tag: "Person",
      params: { id: 1 },
      search: {}
    })
    assert.deepStrictEqual(decoded, {
      _tag: "Person",
      params: { id: 1 },
      search: {}
    })
  })

  it("rejects a tag that names a member of the union", () => {
    assert.throws(
      () => Route.union({ parse: Route.make("/") } as any),
      /Route tag "parse" is reserved/
    )
    assert.throws(
      () => Route.union({ name: Route.make("/") } as any),
      /Route tag "name" is reserved/
    )
    assert.throws(
      // oxlint-disable-next-line unicorn/no-thenable
      () => Route.union({ then: Route.make("/") } as any),
      /Route tag "then" is reserved/
    )
  })

  it("requires a Schema for every param", () => {
    assert.throws(
      () => (Route.make as any)("/people/:id", { params: {} }),
      /no Schema for its :id param/
    )
  })

  it.effect("keeps resolved, printed, and canonical URLs on the same origin", () => {
    const routes = makeRoutes()

    for (
      const [url, _tag, params] of [
        ["/people/%2Fevil.com", "PersonBySlug", { slug: "/evil.com" }],
        ["/files/a%2F%2Fb", "Files", { "*": "a//b" }],
        ["/people/%2E%2E", "NotFound", { "*": "people/.." }],
        ["/files/a/%2Fb", "NotFound", { "*": "files/a//b" }],
        ["/files/..%2Fadmin", "NotFound", { "*": "files/../admin" }]
      ] as const
    ) {
      assert.deepStrictEqual(parse(routes, url), { _tag, params, search: {} })
    }
    const requiredSearch = Route.union({ NotFound: Route.make("/*", { search: { lang: Schema.String } }) })
    assert.isTrue(Option.isNone(requiredSearch.resolve("/%2Fevil.com")))

    assert.strictEqual(routes.NotFound.href({ params: { "*": "/evil.com" } }), "/evil.com")
    for (const slug of ["", ".", ".."]) {
      assert.throws(() => routes.PersonBySlug.href({ params: { slug } }), /can't print/)
    }
    for (const base of ["/en/../admin", "/\t/evil.com"]) {
      routes.setBase(base)
      assert.strictEqual(routes.base(), "")
    }
    assert.throws(() => Route.make("//evil.com"), /invalid static segment/)

    const history = Router.memoryHistory("/\\evil.com")
    return Effect.scoped(Effect.provide(Effect.void, Router.make({ routes, history }))).pipe(
      Effect.map(() => assert.deepStrictEqual(history.entries(), ["/%5Cevil.com"]))
    )
  })

  it("supports optional :name? path segments across all optional Schema shapes", () => {
    const Locale = Schema.Literals(["pl", "de"])
    const DefaultedLocale = Schema.Literals(["en", "pl"]).pipe(
      Schema.withDecodingDefaultKey(Effect.succeed("en" as const))
    )
    const routes = Route.union({
      OptionalKey: Route.make("/:locale?/opt-key", {
        params: { locale: Schema.optionalKey(Locale) }
      }),
      Optional: Route.make("/:locale?/opt", {
        params: { locale: Schema.optional(Locale) }
      }),
      OptionKey: Route.make("/:locale?/option", {
        params: { locale: Schema.OptionFromOptionalKey(Locale) }
      }),
      Defaulted: Route.make("/:locale?/defaulted", {
        params: { locale: DefaultedLocale }
      })
    })

    // optionalKey
    assert.deepStrictEqual(routes.OptionalKey(), { _tag: "OptionalKey", params: {}, search: {} })
    assert.deepStrictEqual(parse(routes, "/opt-key"), { _tag: "OptionalKey", params: {}, search: {} })
    assert.deepStrictEqual(parse(routes, "/pl/opt-key"), {
      _tag: "OptionalKey",
      params: { locale: "pl" },
      search: {}
    })
    assert.strictEqual(routes.print(routes.OptionalKey()), "/opt-key")
    assert.strictEqual(routes.print(routes.OptionalKey({ params: { locale: "pl" } })), "/pl/opt-key")

    // optional
    assert.deepStrictEqual(routes.Optional(), { _tag: "Optional", params: {}, search: {} })
    assert.deepStrictEqual(parse(routes, "/opt"), { _tag: "Optional", params: {}, search: {} })
    assert.deepStrictEqual(parse(routes, "/de/opt"), {
      _tag: "Optional",
      params: { locale: "de" },
      search: {}
    })
    assert.strictEqual(routes.print(routes.Optional()), "/opt")
    assert.strictEqual(routes.print(routes.Optional({ params: { locale: undefined } })), "/opt")
    assert.strictEqual(routes.print(routes.Optional({ params: { locale: "de" } })), "/de/opt")

    // OptionFromOptionalKey
    assert.deepStrictEqual(routes.OptionKey(), {
      _tag: "OptionKey",
      params: { locale: Option.none() },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/option"), {
      _tag: "OptionKey",
      params: { locale: Option.none() },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/pl/option"), {
      _tag: "OptionKey",
      params: { locale: Option.some("pl") },
      search: {}
    })
    assert.strictEqual(routes.print(routes.OptionKey()), "/option")
    assert.strictEqual(
      routes.print(routes.OptionKey({ params: { locale: Option.some("pl") } })),
      "/pl/option"
    )

    // withDecodingDefaultKey
    assert.deepStrictEqual(routes.Defaulted(), {
      _tag: "Defaulted",
      params: { locale: "en" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/defaulted"), {
      _tag: "Defaulted",
      params: { locale: "en" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/pl/defaulted"), {
      _tag: "Defaulted",
      params: { locale: "pl" },
      search: {}
    })
    assert.strictEqual(routes.print(routes.Defaulted()), "/defaulted")
    assert.strictEqual(routes.print(routes.Defaulted({ params: { locale: "en" } })), "/defaulted")
    assert.strictEqual(routes.print(routes.Defaulted({ params: { locale: "pl" } })), "/pl/defaulted")
  })

  it("ranks, backtracks, and respects declaration order for optional :name? segments", () => {
    const Locale = Schema.Literals(["pl", "de"])
    const BlogLocale = Schema.Literals(["pl"])
    const routes = Route.union({
      Home: Route.make("/:locale?", {
        params: { locale: Schema.OptionFromOptionalKey(Locale) }
      }),
      Docs: Route.make("/:locale?/docs", {
        params: { locale: Schema.OptionFromOptionalKey(Locale) }
      }),
      Files: Route.make("/:locale?/files/*", {
        params: { locale: Schema.OptionFromOptionalKey(Locale) }
      }),
      BlogIndex: Route.make("/blog/:blogLocale?", {
        params: { blogLocale: Schema.OptionFromOptionalKey(BlogLocale) }
      }),
      BlogPost: Route.make("/blog/:blogLocale?/:slug", {
        params: { blogLocale: Schema.OptionFromOptionalKey(BlogLocale), slug: Schema.String }
      }),
      NotFound: Route.make("/*")
    })

    // Root and static-over-param ranking
    assert.deepStrictEqual(parse(routes, "/"), {
      _tag: "Home",
      params: { locale: Option.none() },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/pl"), {
      _tag: "Home",
      params: { locale: Option.some("pl") },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/docs"), {
      _tag: "Docs",
      params: { locale: Option.none() },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/de/docs"), {
      _tag: "Docs",
      params: { locale: Option.some("de") },
      search: {}
    })

    // Backtracking / fall-through when optional param fails to decode
    assert.deepStrictEqual(parse(routes, "/unknown"), {
      _tag: "NotFound",
      params: { "*": "unknown" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/fr/docs"), {
      _tag: "NotFound",
      params: { "*": "fr/docs" },
      search: {}
    })

    // Trailing * combined with optional prefix and catch-all unchanged
    assert.deepStrictEqual(parse(routes, "/files/a/b"), {
      _tag: "Files",
      params: { locale: Option.none(), "*": "a/b" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/pl/files/a/b"), {
      _tag: "Files",
      params: { locale: Option.some("pl"), "*": "a/b" },
      search: {}
    })
    assert.strictEqual(routes.print(routes.Files({ params: { "*": "a/b" } })), "/files/a/b")
    assert.strictEqual(
      routes.print(routes.Files({ params: { locale: Option.some("pl"), "*": "a/b" } })),
      "/pl/files/a/b"
    )
    assert.isTrue(Option.getOrThrow(routes.resolve("/nope/here")).notFound)

    // Tie ordering: /blog/:blogLocale? declared before /blog/:blogLocale?/:slug
    assert.deepStrictEqual(parse(routes, "/blog"), {
      _tag: "BlogIndex",
      params: { blogLocale: Option.none() },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/blog/pl"), {
      _tag: "BlogIndex",
      params: { blogLocale: Option.some("pl") },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/blog/hello"), {
      _tag: "BlogPost",
      params: { blogLocale: Option.none(), slug: "hello" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/blog/pl/hello"), {
      _tag: "BlogPost",
      params: { blogLocale: Option.some("pl"), slug: "hello" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/blog/fr/hello"), {
      _tag: "NotFound",
      params: { "*": "blog/fr/hello" },
      search: {}
    })
    for (const url of ["/", "/pl", "/docs", "/de/docs", "/blog", "/blog/pl", "/blog/hello", "/blog/pl/hello"]) {
      assert.strictEqual(routes.print(Option.getOrThrow(routes.parse(url))), url)
    }
  })

  it("supports root /:locale? under /docs/ and # bases, subset, and redirect", () => {
    const Locale = Schema.Literals(["pl", "de"])
    const routes = Route.union(
      {
        Home: Route.make("/:locale?", {
          params: { locale: Schema.OptionFromOptionalKey(Locale) }
        }),
        Docs: Route.make("/:locale?/docs/:slug", {
          params: { locale: Schema.OptionFromOptionalKey(Locale), slug: Schema.String }
        }),
        NotFound: Route.make("/*")
      },
      Route.redirect("/:locale?/legacy/:slug", (params) => ({
        _tag: "Docs",
        params: {
          locale: params.locale !== undefined ? Option.some(params.locale) : Option.none(),
          slug: params.slug
        },
        search: {}
      }))
    )

    // Redirect with optional segment absent and present
    assert.deepStrictEqual(Option.getOrThrow(routes.resolve("/legacy/intro")), {
      route: { _tag: "Docs", params: { locale: Option.none(), slug: "intro" }, search: {} },
      redirected: true,
      notFound: false,
      invalid: []
    })
    assert.deepStrictEqual(Option.getOrThrow(routes.resolve("/pl/legacy/intro")), {
      route: { _tag: "Docs", params: { locale: Option.some("pl" as const), slug: "intro" }, search: {} },
      redirected: true,
      notFound: false,
      invalid: []
    })

    // Subset
    const docsOnly = routes.subset(["Docs"])
    assert.strictEqual(docsOnly.print(docsOnly.Docs({ params: { slug: "a" } })), "/docs/a")
    assert.strictEqual(
      docsOnly.print(docsOnly.Docs({ params: { locale: Option.some("de"), slug: "a" } })),
      "/de/docs/a"
    )
    assert.deepStrictEqual(parse(docsOnly, "/docs/a"), {
      _tag: "Docs",
      params: { locale: Option.none(), slug: "a" },
      search: {}
    })
    assert.deepStrictEqual(parse(docsOnly, "/de/docs/a"), {
      _tag: "Docs",
      params: { locale: Option.some("de"), slug: "a" },
      search: {}
    })
    assert.isUndefined(parse(docsOnly, "/"))

    // Trailing-slash base /docs/
    routes.setBase("/docs/")
    assert.strictEqual(routes.print(routes.Home()), "/docs/")
    assert.strictEqual(routes.print(routes.Home({ params: { locale: Option.some("pl") } })), "/docs/pl")
    assert.isFalse(Option.getOrThrow(routes.resolve("/docs/")).redirected)
    assert.isTrue(Option.getOrThrow(routes.resolve("/docs")).redirected)
    assert.isFalse(Option.getOrThrow(routes.resolve("/docs/pl")).redirected)
    assert.deepStrictEqual(parse(routes, "/docs/pl"), {
      _tag: "Home",
      params: { locale: Option.some("pl") },
      search: {}
    })

    // Fragment base #
    routes.setBase("#")
    assert.strictEqual(routes.print(routes.Home()), "#/")
    assert.strictEqual(routes.print(routes.Home({ params: { locale: Option.some("pl") } })), "#/pl")
    assert.deepStrictEqual(parse(routes, "#"), {
      _tag: "Home",
      params: { locale: Option.none() },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "#/pl"), {
      _tag: "Home",
      params: { locale: Option.some("pl") },
      search: {}
    })
  })

  it("supports multiple optional segments and required search in both variants", () => {
    const routes = Route.union({
      Multi: Route.make("/items/:a?/:b?", {
        params: {
          a: Schema.optionalKey(Schema.Number),
          b: Schema.optionalKey(Schema.String)
        }
      }),
      Search: Route.make("/:locale?/search", {
        params: { locale: Schema.OptionFromOptionalKey(Schema.Literals(["pl"])) },
        search: { q: Schema.String }
      }),
      NotFound: Route.make("/*")
    })

    assert.deepStrictEqual(parse(routes, "/items"), { _tag: "Multi", params: {}, search: {} })
    assert.deepStrictEqual(parse(routes, "/items/42"), { _tag: "Multi", params: { a: 42 }, search: {} })
    assert.deepStrictEqual(parse(routes, "/items/hello"), {
      _tag: "Multi",
      params: { b: "hello" },
      search: {}
    })
    assert.deepStrictEqual(parse(routes, "/items/42/hello"), {
      _tag: "Multi",
      params: { a: 42, b: "hello" },
      search: {}
    })
    for (const url of ["/items", "/items/42", "/items/hello", "/items/42/hello"]) {
      assert.strictEqual(routes.print(Option.getOrThrow(routes.parse(url))), url)
    }

    // Required search in both omitted and present variants
    assert.deepStrictEqual(parse(routes, "/search?q=hi"), {
      _tag: "Search",
      params: { locale: Option.none() },
      search: { q: "hi" }
    })
    assert.deepStrictEqual(parse(routes, "/pl/search?q=hi"), {
      _tag: "Search",
      params: { locale: Option.some("pl") },
      search: { q: "hi" }
    })
    assert.isTrue(Option.getOrThrow(routes.resolve("/search")).notFound)
    assert.isTrue(Option.getOrThrow(routes.resolve("/pl/search")).notFound)
  })

  it("validates optional segments on print, parse, template syntax, and union construction", () => {
    const routes = Route.union({
      Page: Route.make("/:locale?/page", {
        params: { locale: Schema.optionalKey(Schema.String) }
      }),
      NotFound: Route.make("/*")
    })

    // Empty, ".", and ".." are rejected when present
    for (const bad of ["", ".", ".."]) {
      assert.throws(() => routes.Page.href({ params: { locale: bad } }), /can't print/)
    }
    assert.strictEqual(parse(routes, "/%2E/page")?._tag, "NotFound")
    assert.strictEqual(parse(routes, "/%2E%2E/page")?._tag, "NotFound")

    // Empty optional param name
    assert.throws(() => (Route.make as any)("/:?", { params: {} }), /param needs a name/)
    assert.throws(() => (Route.make as any)("/a/:?/b", { params: {} }), /param needs a name/)

    // Non-optional schema at runtime
    assert.throws(
      () =>
        Route.union({
          Bad: (Route.make as any)("/:locale?", { params: { locale: Schema.String } })
        }),
      /optional param :locale\? requires a Schema that decodes when absent/
    )
  })
})
