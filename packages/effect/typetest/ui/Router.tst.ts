import { Effect, Schema } from "effect"
import { Command, Component, Route, Router, UiSchema } from "effect/ui"
import { describe, expect, it } from "tstyche"

const AppRoute = Route.union({
  Home: Route.make("/"),
  Search: Route.make("/search", {
    search: {
      q: Schema.optional(Schema.String),
      page: Schema.Number.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1)))
    }
  }),
  NotFound: Route.make("/*")
})
const SearchRoute = AppRoute.subset(["Search"])
const search = SearchRoute.Search()

describe("Router.patchSearch", () => {
  it("types the patch by the held route's search fields", () => {
    expect<Router.SearchPatch<typeof search>>().type.toBe<
      { readonly q?: string | undefined; readonly page?: number | undefined }
    >()
    expect(Router.patchSearch(AppRoute, search, { q: "a" })).type.toBe<
      Command.Issued<
        Router.PatchOutcome,
        Router.PatchSearch,
        Router.PatchOutcome,
        "Effect"
      >
    >()
    expect(Router.patchSearch).type.toBeCallableWith(AppRoute, search, {})
    // undefined removes a param, or resets a defaulted one.
    expect(Router.patchSearch).type.toBeCallableWith(AppRoute, search, {
      q: undefined,
      page: undefined
    })
    expect(Router.patchSearch).type.toBeCallableWith(AppRoute, search, {
      page: 2
    }, { history: "push", scroll: true })
    expect(Router.patchSearch).type.not.toBeCallableWith(AppRoute, search, {
      page: "2"
    })
    expect(Router.patchSearch).type.not.toBeCallableWith(AppRoute, search, {
      tab: "x"
    })
    expect(Router.patchSearch).type.not.toBeCallableWith(AppRoute, search, {
      q: "a"
    }, { history: "pop" })
  })

  it("takes a held route that is a member of the union", () => {
    const Other = Route.union({
      Search: Route.make("/search", { search: { q: Schema.Number } })
    })
    expect(Router.patchSearch).type.toBeCallableWith(SearchRoute, search, {
      q: "a"
    })
    expect(Router.patchSearch).type.not.toBeCallableWith(
      AppRoute.subset(["Home"]),
      search,
      { q: "a" }
    )
    expect(Router.patchSearch).type.not.toBeCallableWith(AppRoute, {
      _tag: "Search"
    }, { q: "a" })
    expect(Router.patchSearch).type.not.toBeCallableWith(
      AppRoute,
      Other.Search({ search: { q: 1 } }),
      {}
    )
  })

  it("adds stale to the outcome, and PatchSearch to the requirements", () => {
    expect<Router.PatchOutcome>().type.toBe<"navigated" | "blocked" | "stale">()
    const Message = UiSchema.TaggedEnum({
      Typed: { value: Schema.String },
      Patched: {}
    })
    const Box = Component.define({
      name: "Box",
      props: Schema.Struct({ route: SearchRoute }),
      model: Schema.Struct({ typed: Schema.Number }),
      message: Message
    }).make({
      init: () => ({ typed: 0 }),
      update: ($, message) =>
        message._tag === "Typed"
          ? $.run(
            Router.patchSearch(AppRoute, $.props.route, {
              q: message.value || undefined
            }).pipe(
              Command.map(() => Message.Patched())
            )
          )
          : $.model,
      view: (h) => h.text("")
    })
    expect<Component.Requirements<typeof Box>>().type.toBe<Router.PatchSearch>()
  })
})

describe("Router.pages", () => {
  class CmdA extends Command.Service<CmdA>()("CmdA", { args: {}, success: Schema.Void }) {}
  class CmdB extends Command.Service<CmdB>()("CmdB", { args: {}, success: Schema.Void }) {}
  class CmdC extends Command.Service<CmdC>()("CmdC", { args: {}, success: Schema.Void }) {}
  class CmdFallback extends Command.Service<CmdFallback>()("CmdFallback", { args: {}, success: Schema.Void }) {}

  const SearchEvents = UiSchema.TaggedEnum({
    Saved: { id: Schema.String },
    Reset: {}
  })

  const Home = Component.define({
    name: "Home",
    model: Schema.Struct({}),
    message: Schema.Never
  }).make({
    init: ($) => $.set({}).run(CmdA.make({}).pipe(Command.asNoop)),
    update: ($) => $.model,
    view: (h) => h.text("Home")
  })

  const SearchPage = Component.define({
    name: "SearchPage",
    props: Schema.Struct({ q: Schema.optional(Schema.String), label: Schema.Literal("search") }),
    model: Schema.Struct({}),
    message: Schema.Never,
    events: SearchEvents
  }).make({
    init: ($) => $.set({}).run(CmdB.make({}).pipe(Command.asNoop)),
    update: ($) => $.model,
    view: (h) => h.text(h.props.q ?? "")
  })

  const NotFound = Component.define({
    name: "NotFound",
    model: Schema.Struct({}),
    message: Schema.Never
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => h.text("404")
  })

  const LazyNotFound = Component.lazy("LazyNotFound", async () =>
    Component.define({
      name: "LazyNotFoundInner",
      model: Schema.Struct({}),
      message: Schema.Never
    }).make({
      init: ($) => $.set({}).run(CmdC.make({}).pipe(Command.asNoop)),
      update: ($) => $.model,
      view: (h) => h.text("404")
    }))

  const FallbackBanner = Component.define({
    name: "FallbackBanner",
    model: Schema.Struct({}),
    message: Schema.Never
  }).make({
    init: ($) => $.set({}).run(CmdFallback.make({}).pipe(Command.asNoop)),
    update: ($) => $.model,
    view: (h) => h.text("loading")
  })

  it("preserves exact R union across eager and lazy pages and infers Msg from h", () => {
    const pages = Router.pages()(AppRoute, {
      Home: { component: Home },
      Search: {
        component: SearchPage,
        props: (route) => ({ q: route.search.q, label: "search" })
      },
      NotFound: { component: LazyNotFound }
    })

    const App = Component.define({
      name: "App",
      props: Schema.Struct({ route: AppRoute }),
      model: Schema.Struct({ route: AppRoute }),
      message: Schema.Literals(["Saved", "Fallback"])
    }).make({
      init: ($) => ({ route: $.props.route }),
      update: ($) => $.model,
      view: (h, model) =>
        pages(h, {
          route: model.route,
          fallback: () => FallbackBanner(h, {}),
          onEmit: {
            Search: {
              Saved: ({ id }) => {
                expect(id).type.toBe<string>()
                return "Saved"
              },
              Reset: () => undefined
            }
          }
        })
    })

    expect<Component.Requirements<typeof App>>().type.toBe<CmdA | CmdB | CmdC | CmdFallback>()
    expect(pages.routes).type.toBe<typeof AppRoute>()
    expect(pages.entries.Home).type.toBe<Router.Pages.Entry>()
    expect(pages.entries.Search).type.toBe<Router.Pages.Entry>()
    expect(pages.entries.NotFound).type.toBe<Router.Pages.Entry>()

    // onEmit rejects non-emitting routes and wrong Msg returns (NoInfer<Msg>).
    Component.define({
      name: "BadMsgApp",
      props: Schema.Struct({ route: AppRoute }),
      model: Schema.Struct({ route: AppRoute }),
      message: Schema.Literal("OnlyValid")
    }).make({
      init: ($) => ({ route: $.props.route }),
      update: ($) => $.model,
      view: (h, model) =>
        h.el(
          "div",
          pages(h, {
            route: model.route,
            // @ts-expect-error Argument of type '"Wrong"' is not assignable to parameter of type 'Handler<"OnlyValid", unknown>'
            fallback: () => h.el("button").on("click", "Wrong").children("loading")
          }),
          pages(h, {
            route: model.route,
            onEmit: {
              // @ts-expect-error 'Home' does not exist
              Home: () => "OnlyValid"
            }
          }),
          pages(h, {
            route: model.route,
            onEmit: {
              // @ts-expect-error Type '"Wrong"' is not assignable to type '"OnlyValid"'
              Search: () => "Wrong"
            }
          })
        )
    })
  })

  it("rejects erased components via NotErased so R cannot widen to any", () => {
    const erasedAny = Home as unknown as Component.Any
    const erasedMountable = Home as unknown as Component.Mountable.Any
    const erasedLazy = LazyNotFound as unknown as Component.Lazy.Any

    Router.pages()(AppRoute, {
      // @ts-expect-error Router.pages cannot accept an erased component
      Home: { component: erasedAny },
      Search: { component: SearchPage, props: (route) => ({ q: route.search.q, label: "search" }) },
      NotFound: { component: NotFound }
    })

    Router.pages()(AppRoute, {
      // @ts-expect-error Router.pages cannot accept an erased component
      Home: { component: erasedMountable },
      Search: { component: SearchPage, props: (route) => ({ q: route.search.q, label: "search" }) },
      NotFound: { component: NotFound }
    })

    Router.pages()(AppRoute, {
      Home: { component: Home },
      Search: { component: SearchPage, props: (route) => ({ q: route.search.q, label: "search" }) },
      // @ts-expect-error Router.pages cannot accept an erased component
      NotFound: { component: erasedLazy }
    })
  })

  it("enforces exhaustiveness, rejects unknown tags, and distinguishes required vs optional props", () => {
    Router.pages()(
      AppRoute,
      // @ts-expect-error Property 'NotFound' is missing
      {
        Home: { component: Home },
        Search: { component: SearchPage, props: (route) => ({ q: route.search.q, label: "search" }) }
      }
    )

    Router.pages()(AppRoute, {
      Home: { component: Home },
      Search: { component: SearchPage, props: (route) => ({ q: route.search.q, label: "search" }) },
      NotFound: { component: NotFound },
      // @ts-expect-error is not assignable to type 'never'
      Extra: { component: NotFound }
    })

    const withExtra = {
      Home: { component: Home },
      Search: {
        component: SearchPage,
        props: (route: Extract<typeof AppRoute.Type, { readonly _tag: "Search" }>) => ({
          q: route.search.q,
          label: "search" as const
        })
      },
      NotFound: { component: NotFound },
      Extra: { component: NotFound }
    }
    // @ts-expect-error is not assignable to type 'never'
    Router.pages()(AppRoute, withExtra)

    Router.pages()(AppRoute, {
      Home: { component: Home },
      // @ts-expect-error Property 'props' is missing
      Search: { component: SearchPage },
      NotFound: { component: NotFound }
    })
  })

  it("handles void vs explicit Context and preserves variance in Context, out R", () => {
    interface BaseCtx {
      readonly locale: string
    }
    interface SubCtx extends BaseCtx {
      readonly theme: string
    }

    const voidPages = Router.pages()(AppRoute, {
      Home: { component: Home },
      Search: { component: SearchPage, props: (route) => ({ q: route.search.q, label: "search" }) },
      NotFound: { component: NotFound }
    })

    const ctxPages = Router.pages<BaseCtx>()(AppRoute, {
      Home: { component: Home },
      Search: {
        component: SearchPage,
        key: (route, ctx) => {
          expect(ctx).type.toBe<BaseCtx>()
          return `${route._tag}:${ctx.locale}`
        },
        props: (route, ctx) => {
          expect(ctx).type.toBe<BaseCtx>()
          return { q: route.search.q ?? ctx.locale, label: "search" }
        }
      },
      NotFound: { component: NotFound }
    })

    Component.define({
      name: "CtxCheck",
      props: Schema.Struct({ route: AppRoute }),
      model: Schema.Struct({ route: AppRoute }),
      message: Schema.Never
    }).make({
      init: ($) => ({ route: $.props.route }),
      update: ($) => $.model,
      view: (h, model) =>
        h.el(
          "div",
          voidPages(h, { route: model.route }),
          // @ts-expect-error Property 'context' is missing
          ctxPages(h, { route: model.route }),
          ctxPages(h, { route: model.route, context: { locale: "en" } })
        )
    })

    const widened: Router.Pages<
      typeof AppRoute,
      SubCtx,
      CmdA | CmdB | Router.Push,
      { readonly Search: typeof SearchEvents.Type }
    > = ctxPages
    expect(widened).type.toBeAssignableTo<
      Router.Pages<
        typeof AppRoute,
        SubCtx,
        CmdA | CmdB | Router.Push,
        { readonly Search: typeof SearchEvents.Type }
      >
    >()

    // @ts-expect-error Property 'locale' is missing
    const badCtx: Router.Pages<
      typeof AppRoute,
      { readonly other: number },
      CmdA | CmdB,
      { readonly Search: typeof SearchEvents.Type }
    > = ctxPages
    void badCtx
  })

  it("scales cleanly to 20 routes without losing R precision", () => {
    const BigRoute = Route.union({
      R01: Route.make("/r01"),
      R02: Route.make("/r02"),
      R03: Route.make("/r03"),
      R04: Route.make("/r04"),
      R05: Route.make("/r05"),
      R06: Route.make("/r06"),
      R07: Route.make("/r07"),
      R08: Route.make("/r08"),
      R09: Route.make("/r09"),
      R10: Route.make("/r10"),
      R11: Route.make("/r11"),
      R12: Route.make("/r12"),
      R13: Route.make("/r13"),
      R14: Route.make("/r14"),
      R15: Route.make("/r15"),
      R16: Route.make("/r16"),
      R17: Route.make("/r17"),
      R18: Route.make("/r18"),
      R19: Route.make("/r19"),
      R20: Route.make("/r20")
    })

    const bigPages = Router.pages()(BigRoute, {
      R01: { component: Home },
      R02: { component: NotFound },
      R03: { component: NotFound },
      R04: { component: NotFound },
      R05: { component: NotFound },
      R06: { component: NotFound },
      R07: { component: NotFound },
      R08: { component: NotFound },
      R09: { component: NotFound },
      R10: { component: SearchPage, props: (_route) => ({ label: "search" }) },
      R11: { component: NotFound },
      R12: { component: NotFound },
      R13: { component: NotFound },
      R14: { component: NotFound },
      R15: { component: NotFound },
      R16: { component: NotFound },
      R17: { component: NotFound },
      R18: { component: NotFound },
      R19: { component: NotFound },
      R20: { component: LazyNotFound }
    })

    const BigShell = Component.define({
      name: "BigShell",
      props: Schema.Struct({ route: BigRoute }),
      model: Schema.Struct({ route: BigRoute }),
      message: Schema.Never
    }).make({
      init: ($) => ({ route: $.props.route }),
      update: ($) => $.model,
      view: (h, model) => bigPages(h, { route: model.route })
    })

    expect<Component.Requirements<typeof BigShell>>().type.toBe<CmdA | CmdB | CmdC>()
  })
})
