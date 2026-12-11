import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Component, Route, Router, UiSchema } from "effect/ui"
import { Locator, TestHost } from "effect/ui/testing"

const later = <A>(value: A) => new Promise<A>((resolve) => setTimeout(() => resolve(value), 10))

const click = (root: TestHost.TestRoot<any, any, any>, text: string) =>
  Locator.fire(root.get(Locator.text(text, { exact: true })), "click")

const AppRoute = Route.union({
  Home: Route.make("/"),
  Item: Route.make("/items/:id", {
    params: { id: Schema.String },
    search: { tab: Schema.optional(Schema.String) }
  }),
  Create: Route.make("/items/new"),
  Edit: Route.make("/items/:id/edit", {
    params: { id: Schema.String }
  }),
  Lazy: Route.make("/lazy"),
  NotFound: Route.make("/*")
})

const ItemEvents = UiSchema.TaggedEnum({
  Saved: { id: Schema.String },
  Deleted: {}
})

const HomePage = Component.define({
  name: "HomePage",
  model: Schema.Struct({}),
  message: Schema.Never
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.el("h1", "Home")
})

const ItemPage = Component.define({
  name: "ItemPage",
  props: Schema.Struct({
    id: Schema.String,
    tab: Schema.optional(Schema.String),
    locale: Schema.String
  }),
  model: Schema.Struct({ clicks: Schema.Number }),
  message: UiSchema.TaggedEnum({ Clicked: {}, Save: {}, Delete: {} }),
  events: ItemEvents
}).make({
  init: () => ({ clicks: 0 }),
  update: {
    Clicked: ($) => $.evolve({ clicks: (n) => n + 1 }),
    Save: ($) => $.emit(ItemEvents.Saved({ id: $.props.id })),
    Delete: ($) => $.emit(ItemEvents.Deleted())
  },
  view: (h, model) =>
    h.el(
      "div",
      h.el("h1", `Item ${h.props.id} (${h.props.tab ?? "main"}) [${h.props.locale}] clicks=${model.clicks}`),
      h.el("button").on("click", { _tag: "Clicked" }).children("Inc"),
      h.el("button").on("click", { _tag: "Save" }).children("Save"),
      h.el("button").on("click", { _tag: "Delete" }).children("Delete")
    )
})

const EditorPage = Component.define({
  name: "EditorPage",
  props: Schema.Struct({ mode: Schema.Literals(["create", "edit"]), id: Schema.optional(Schema.String) }),
  model: Schema.Struct({}),
  message: Schema.Never
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.el("h1", h.props.mode === "create" ? "Create item" : `Edit ${h.props.id}`)
})

const NotFoundPage = Component.define({
  name: "NotFoundPage",
  model: Schema.Struct({}),
  message: Schema.Never
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.el("h1", "Not Found")
})

describe("Router.pages", () => {
  it.effect("exposes static .routes and .entries metadata and renders matched routes with props and context", () =>
    Effect.gen(function*() {
      const LazyPage = Component.lazy("LazyPage", () => later(HomePage))

      const sharedEditor = {
        component: EditorPage,
        props: (
          route:
            | Extract<typeof AppRoute.Type, { readonly _tag: "Create" }>
            | Extract<typeof AppRoute.Type, { readonly _tag: "Edit" }>
        ) =>
          route._tag === "Create"
            ? { mode: "create" as const }
            : { mode: "edit" as const, id: route.params.id }
      }

      const pages = Router.pages<{ readonly locale: string }>()(AppRoute, {
        Home: { component: HomePage },
        Item: {
          component: ItemPage,
          props: (route, ctx) => ({ id: route.params.id, tab: route.search.tab, locale: ctx.locale })
        },
        Create: sharedEditor,
        Edit: sharedEditor,
        Lazy: { component: LazyPage },
        NotFound: { component: NotFoundPage }
      })

      assert.strictEqual(pages[Router.PagesTypeId], Router.PagesTypeId)
      assert.strictEqual(pages.routes, AppRoute)
      assert.isTrue(Object.isFrozen(pages.entries))
      assert.strictEqual(pages.entries.Home.tag, "Home")
      assert.strictEqual(pages.entries.Home.route, AppRoute.routes.Home)
      assert.strictEqual(pages.entries.Home.component, HomePage)
      assert.strictEqual(pages.entries.Create.component, EditorPage)
      assert.strictEqual(pages.entries.Edit.component, EditorPage)
      assert.strictEqual(pages.entries.Lazy.component, LazyPage)

      const ShellMessage = UiSchema.TaggedEnum({
        ChangedRoute: { route: AppRoute },
        GotSaved: { id: Schema.String },
        GotDeleted: {}
      })

      const Shell = Component.define({
        name: "Shell",
        props: Schema.Struct({ route: AppRoute, locale: Schema.String }),
        model: Schema.Struct({ route: AppRoute, log: Schema.Array(Schema.String) }),
        message: ShellMessage
      }).make({
        init: ($) => ({ route: $.props.route, log: [] }),
        update: {
          ChangedRoute: ($, { route }) => $.evolve({ route }),
          GotSaved: ($, { id }) => $.evolve({ log: (l) => [...l, `saved:${id}`] }),
          GotDeleted: ($) => $.evolve({ log: (l) => [...l, "deleted"] })
        },
        subscriptions: ({ model }) => [
          Router.subscription(AppRoute, model.route, (route) => ShellMessage.ChangedRoute({ route }))
        ],
        view: (h, model) =>
          pages(h, {
            route: model.route,
            context: { locale: h.props.locale },
            fallback: (result) => h.el("p", result._tag === "Initial" ? "Loading lazy..." : "Failed"),
            onEmit: {
              Item: {
                Saved: ({ id }) => ShellMessage.GotSaved({ id }),
                Deleted: () => ShellMessage.GotDeleted()
              }
            }
          })
      })

      const root = yield* TestHost.mount(
        Shell,
        Effect.map(Router.currentRoute(AppRoute), (route) => ({ route, locale: "en" }))
      )
      const router = yield* Router.Router

      assert.strictEqual(root.text(), "Home")

      // Navigate to Item: props and context flow through, onEmit dispatches to Shell.
      yield* router.navigate("/items/42?tab=info")
      yield* TestHost.settle
      assert.include(root.text(), "Item 42 (info) [en] clicks=0")

      click(root, "Inc")
      yield* TestHost.settle
      assert.include(root.text(), "clicks=1")

      // Default key is routes.printPath(route): search-only change keeps component state mounted.
      yield* router.navigate("/items/42?tab=settings")
      yield* TestHost.settle
      assert.include(root.text(), "Item 42 (settings) [en] clicks=1")

      // Path change remounts with fresh state.
      yield* router.navigate("/items/99")
      yield* TestHost.settle
      assert.include(root.text(), "Item 99 (main) [en] clicks=0")

      // onEmit per-tag handlers work.
      click(root, "Save")
      click(root, "Delete")
      yield* TestHost.settle
      assert.deepStrictEqual(root.model()?.log, ["saved:99", "deleted"])

      // Shared entry across paired tags (Create and Edit).
      yield* router.navigate("/items/new")
      yield* TestHost.settle
      assert.strictEqual(root.text(), "Create item")

      yield* router.navigate("/items/7/edit")
      yield* TestHost.settle
      assert.strictEqual(root.text(), "Edit 7")

      // Lazy page shows fallback until loaded, then renders loaded component.
      const beforeLazy = root.frames().length
      yield* router.navigate("/lazy")
      yield* TestHost.settle
      assert.deepStrictEqual(root.frames().slice(beforeLazy), ["Loading lazy...", "Home"])

      // NotFound route.
      yield* router.navigate("/missing/path")
      yield* TestHost.settle
      assert.strictEqual(root.text(), "Not Found")
    }).pipe(
      Effect.provide(Router.memory({ routes: AppRoute, url: "/" })),
      Effect.provide(TestHost.layer()),
      Effect.scoped
    ))

  it.effect("supports custom key and function-form onEmit", () =>
    Effect.gen(function*() {
      const pages = Router.pages<{ readonly epoch: number }>()(AppRoute, {
        Home: { component: HomePage },
        Item: {
          component: ItemPage,
          key: (route, ctx) => `${route.params.id}:${route.search.tab ?? ""}:${ctx.epoch}`,
          props: (route) => ({ id: route.params.id, tab: route.search.tab, locale: "pl" })
        },
        Create: { component: EditorPage, props: () => ({ mode: "create" as const }) },
        Edit: { component: EditorPage, props: (route) => ({ mode: "edit" as const, id: route.params.id }) },
        Lazy: { component: HomePage },
        NotFound: { component: NotFoundPage }
      })

      const ShellMessage = UiSchema.TaggedEnum({
        ChangedRoute: { route: AppRoute },
        BumpEpoch: {},
        Emitted: { tag: Schema.String }
      })

      const Shell = Component.define({
        name: "CustomKeyShell",
        props: Schema.Struct({ route: AppRoute }),
        model: Schema.Struct({ route: AppRoute, epoch: Schema.Number, emitted: Schema.Array(Schema.String) }),
        message: ShellMessage
      }).make({
        init: ($) => ({ route: $.props.route, epoch: 1, emitted: [] }),
        update: {
          ChangedRoute: ($, { route }) => $.evolve({ route }),
          BumpEpoch: ($) => $.evolve({ epoch: (n) => n + 1 }),
          Emitted: ($, { tag }) => $.evolve({ emitted: (list) => [...list, tag] })
        },
        subscriptions: ({ model }) => [
          Router.subscription(AppRoute, model.route, (route) => ShellMessage.ChangedRoute({ route }))
        ],
        view: (h, model) =>
          h.el(
            "section",
            h.el("button").on("click", ShellMessage.BumpEpoch()).children("Bump"),
            pages(h, {
              route: model.route,
              context: { epoch: model.epoch },
              onEmit: {
                Item: (event) => ShellMessage.Emitted({ tag: event._tag })
              }
            })
          )
      })

      const root = yield* TestHost.mount(Shell, Router.props(AppRoute))
      const router = yield* Router.Router

      assert.include(root.text(), "Item 1 (a) [pl] clicks=0")
      click(root, "Inc")
      yield* TestHost.settle
      assert.include(root.text(), "clicks=1")

      // Custom key includes search.tab, so changing tab remounts and resets clicks.
      yield* router.navigate("/items/1?tab=b")
      yield* TestHost.settle
      assert.include(root.text(), "Item 1 (b) [pl] clicks=0")

      // Custom key includes context.epoch, so bumping epoch remounts too.
      click(root, "Inc")
      yield* TestHost.settle
      assert.include(root.text(), "clicks=1")
      click(root, "Bump")
      yield* TestHost.settle
      assert.include(root.text(), "clicks=0")

      // Function-form onEmit receives all events for that route's component.
      click(root, "Save")
      click(root, "Delete")
      yield* TestHost.settle
      assert.deepStrictEqual(root.model()?.emitted, ["Saved", "Deleted"])
    }).pipe(
      Effect.provide(Router.memory({ routes: AppRoute, url: "/items/1?tab=a" })),
      Effect.provide(TestHost.layer()),
      Effect.scoped
    ))
})
