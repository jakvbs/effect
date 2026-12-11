import { assert, describe, it } from "@effect/vitest"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { Component, Query, UiSchema } from "effect/ui"
import { Html } from "effect/ui/html"

class SvcA extends Context.Service<SvcA, { readonly a: string }>()("DescribeSvcA") {}
class SvcB extends Context.Service<SvcB, { readonly b: number }>()("DescribeSvcB") {}

class OneQuery extends Query.Service<OneQuery>()("describe/OneQuery", {
  args: { id: Schema.String },
  success: Schema.String,
  error: Schema.Never,
  staleTime: "1 minute"
}) {}

class ManyQuery extends Query.Service<ManyQuery>()("describe/ManyQuery", {
  args: { id: Schema.String },
  success: Schema.Number,
  error: Schema.Never,
  staleTime: "1 minute"
}) {}

const FeedPage = Schema.Struct({ items: Schema.Array(Schema.String) })

class FeedQuery extends Query.InfiniteService<FeedQuery>()("describe/FeedQuery", {
  args: { topic: Schema.String },
  page: FeedPage,
  items: (page) => page.items,
  key: (item) => item,
  error: Schema.Never,
  cursor: Schema.Number,
  next: () => Option.none(),
  staleTime: "1 minute"
}) {}

const ThemeMessage = UiSchema.TaggedEnum({ Toggled: {}, Ignored: {} })
const ThemeSchema = Schema.Struct({ dark: Schema.Boolean })

const ThemeKey = Component.sharedKey({
  name: "ThemeProvider",
  schema: ThemeSchema,
  message: ThemeMessage,
  receives: ["Toggled"],
  reports: Schema.String
})

const ThemeProvider = Component.define({
  name: "ThemeProvider",
  model: Schema.Struct({ dark: Schema.Boolean }),
  message: ThemeMessage,
  shares: {
    key: ThemeKey,
    schema: ThemeSchema,
    receives: ["Toggled"],
    value: ({ model }) => ({ dark: model.dark }),
    collects: {
      schema: Schema.String,
      onChange: () => ThemeMessage.Ignored()
    }
  }
}).make({
  init: () => ({ dark: false }),
  update: ($) => $.model
})

const CounterProvider = Component.define({
  name: "CounterProvider",
  props: Schema.Struct({ start: Schema.Number }),
  model: Schema.Number,
  message: Schema.Never,
  shares: ({ model }) => model
}).make({
  init: ($) => $.props.start,
  update: ($) => $.model
})

const NestedHostProvider = Component.define({
  name: "NestedHostProvider",
  model: Schema.Struct({}),
  message: Schema.Never,
  reads: { theme: ThemeKey },
  shares: () => "nested"
}).make({
  init: () => ({}),
  update: ($) => $.model
})

const FullProps = Schema.Struct({ id: Schema.String, ids: Schema.Array(Schema.String) })
const FullModel = Schema.Struct({ count: Schema.Number })
const FullMessage = UiSchema.TaggedEnum({ Ping: {} })
const FullEvents = UiSchema.TaggedEnum({ Done: { ok: Schema.Boolean } })

const FullDef = Html.component({
  name: "FullComponent",
  props: FullProps,
  model: FullModel,
  message: FullMessage,
  events: FullEvents,
  slots: ["header", "body"],
  reads: {
    theme: ThemeKey,
    counter: { provider: CounterProvider, optional: true }
  },
  queries: {
    one: { query: OneQuery, args: ({ props }) => ({ id: props.id }) },
    many: { queryMany: ManyQuery, args: ({ props }) => props.ids.map((id) => ({ id })) },
    feed: { query: FeedQuery, args: ({ props }) => ({ topic: props.id }) }
  }
})

const FullComponent = FullDef.make({
  init: () => ({ count: 0 }),
  update: ($) => $.model,
  view: (h) => h.div(h.slots.header, h.slots.body)
})

const HeadlessParts = Component.define({
  name: "HeadlessParts",
  props: Schema.Struct({ label: Schema.String }),
  model: Schema.Struct({ active: Schema.Boolean }),
  message: Schema.Never,
  events: FullEvents,
  reads: {
    theme: { provider: ThemeProvider, optional: true }
  },
  queries: {
    one: { query: OneQuery, args: ({ props }) => ({ id: props.label }) }
  }
}).make({
  init: () => ({ active: false }),
  update: ($) => $.model,
  parts: (p, model) => ({ label: p.props.label, active: model.active })
})

describe("Component.describe", () => {
  it("describes a mountable component with queries, reads, slots and vocabulary", () => {
    const desc = Component.describe(FullComponent)

    assert.strictEqual(desc.name, "FullComponent")
    assert.strictEqual(desc.definition, FullDef)
    assert.strictEqual(desc.headless, false)
    assert.strictEqual(desc.vocabulary, "html")
    assert.strictEqual(desc.props, FullProps)
    assert.strictEqual(desc.model, FullModel)
    assert.strictEqual(desc.message, FullMessage)
    assert.strictEqual(desc.events, FullEvents)
    assert.strictEqual(desc.shares, undefined)
    assert.deepStrictEqual(desc.slots, ["header", "body"])
    assert.deepStrictEqual(desc.hosts, [])
    assert.strictEqual(desc.layer, undefined)
    assert.deepStrictEqual(desc.queries, [
      { name: "one", query: OneQuery, queryName: "describe/OneQuery", kind: "one" },
      { name: "many", query: ManyQuery, queryName: "describe/ManyQuery", kind: "many" },
      { name: "feed", query: FeedQuery, queryName: "describe/FeedQuery", kind: "infinite" }
    ])
    assert.deepStrictEqual(desc.reads, [
      { name: "theme", provider: "ThemeProvider", optional: false },
      { name: "counter", provider: "CounterProvider", optional: true }
    ])
  })

  it("describes headless components, shares, receives, collects and self-reads", () => {
    const themeDesc = Component.describe(ThemeProvider)
    assert.strictEqual(themeDesc.name, "ThemeProvider")
    assert.strictEqual(themeDesc.headless, true)
    assert.strictEqual(themeDesc.vocabulary, undefined)
    assert.isDefined(themeDesc.shares)
    assert.strictEqual(themeDesc.shares!.key, "ThemeProvider")
    assert.isDefined(themeDesc.shares!.schema)
    assert.strictEqual(themeDesc.shares!.receives, ThemeProvider.definition.receives)
    assert.strictEqual(themeDesc.shares!.collects, Schema.String)
    assert.deepStrictEqual(themeDesc.slots, [])
    assert.deepStrictEqual(themeDesc.hosts, [])
    assert.strictEqual(themeDesc.layer, undefined)

    const counterDesc = Component.describe(CounterProvider)
    assert.strictEqual(counterDesc.headless, true)
    assert.isDefined(counterDesc.shares)
    assert.strictEqual(counterDesc.shares!.key, "CounterProvider")
    assert.strictEqual(counterDesc.shares!.schema, undefined)
    assert.strictEqual(counterDesc.shares!.receives, Schema.Never)
    assert.strictEqual(counterDesc.shares!.collects, undefined)

    const partsDesc = Component.describe(HeadlessParts)
    assert.strictEqual(partsDesc.headless, true)
    assert.strictEqual(partsDesc.vocabulary, undefined)
    assert.strictEqual(partsDesc.shares, undefined)
    assert.deepStrictEqual(partsDesc.queries, [
      { name: "one", query: OneQuery, queryName: "describe/OneQuery", kind: "one" }
    ])
    assert.deepStrictEqual(partsDesc.reads, [
      { name: "theme", provider: "ThemeProvider", optional: true }
    ])

    const SelfReader = Component.define({
      name: "SelfReader",
      model: Schema.Number,
      message: Schema.Never,
      shares: ({ model }) => model,
      reads: { parent: { provider: "self", optional: true } }
    }).make({
      init: () => 0,
      update: ($) => $.model
    })
    assert.deepStrictEqual(Component.describe(SelfReader).reads, [
      { name: "parent", provider: "SelfReader", optional: true }
    ])
  })

  it("preserves metadata across all 7 Component.provide variants", () => {
    const layerA = Layer.succeed(SvcA, { a: "a" })
    const layerB = Layer.succeed(SvcB, { b: 1 })

    const assertPreserved = (desc: Component.Description) => {
      assert.strictEqual(desc.name, "FullComponent")
      assert.strictEqual(desc.definition, FullDef)
      assert.strictEqual(desc.headless, false)
      assert.strictEqual(desc.vocabulary, "html")
      assert.strictEqual(desc.props, FullProps)
      assert.strictEqual(desc.model, FullModel)
      assert.strictEqual(desc.message, FullMessage)
      assert.strictEqual(desc.events, FullEvents)
      assert.deepStrictEqual(desc.slots, ["header", "body"])
      assert.strictEqual(desc.queries.length, 3)
      assert.strictEqual(desc.reads.length, 2)
    }

    // 1. Single static Layer
    const v1 = Component.describe(FullComponent.pipe(Component.provide(layerA)))
    assertPreserved(v1)
    assert.deepStrictEqual(v1.layer, { shared: true, keyed: 0, server: true })
    assert.deepStrictEqual(v1.hosts, [])

    // 2. List of static Layers
    const v2 = Component.describe(FullComponent.pipe(Component.provide([layerA, layerB])))
    assertPreserved(v2)
    assert.deepStrictEqual(v2.layer, { shared: true, keyed: 0, server: true })
    assert.deepStrictEqual(v2.hosts, [])

    // 3. Static Layer with { local: true, server: false }
    const v3 = Component.describe(FullComponent.pipe(Component.provide(layerA, { local: true, server: false })))
    assertPreserved(v3)
    assert.deepStrictEqual(v3.layer, { shared: false, keyed: 0, server: false })

    // 4. Factory (props) => Layer
    const v4 = Component.describe(
      Component.provide(FullComponent, (props) => Layer.succeed(SvcA, { a: props.id }))
    )
    assertPreserved(v4)
    assert.deepStrictEqual(v4.layer, { shared: false, keyed: 0, server: true })

    // 5. Keyed { key, layer } (single and chained)
    const keyedOnce = Component.provide(FullComponent, {
      key: (props) => props.id,
      layer: (id) => Layer.succeed(SvcA, { a: id })
    })
    const v5a = Component.describe(keyedOnce)
    assertPreserved(v5a)
    assert.deepStrictEqual(v5a.layer, { shared: false, keyed: 1, server: true })

    const keyedTwice = Component.provide(
      keyedOnce,
      {
        key: (_props, model) => model.count,
        layer: (count) => Layer.succeed(SvcB, { b: count })
      },
      { server: false }
    )
    const v5b = Component.describe(keyedTwice)
    assertPreserved(v5b)
    assert.deepStrictEqual(v5b.layer, { shared: false, keyed: 2, server: false })

    // 6. Providers-only list (plain provider + { provider, props })
    const v6 = Component.describe(
      Component.provide(FullComponent, [
        ThemeProvider,
        { provider: CounterProvider, props: (props) => ({ start: props.id.length }) }
      ])
    )
    assertPreserved(v6)
    assert.strictEqual(v6.layer, undefined)
    assert.deepStrictEqual(v6.hosts.map((h) => h.name), ["ThemeProvider", "CounterProvider"])
    assert.strictEqual(v6.hosts[0].shares?.key, "ThemeProvider")
    assert.strictEqual(v6.hosts[1].shares?.key, "CounterProvider")

    // 7. Mixed providers + Layers (with onFailure + server: false) and chained hosts
    const fallingLayer = Layer.effect(SvcA, Effect.fail("boom" as const))
    const v7 = Component.describe(
      Component.provide(
        Component.provide(FullComponent, [NestedHostProvider]),
        [ThemeProvider, fallingLayer],
        { onFailure: () => FullMessage.Ping(), server: false }
      )
    )
    assertPreserved(v7)
    assert.deepStrictEqual(v7.layer, { shared: true, keyed: 0, server: false })
    assert.deepStrictEqual(v7.hosts.map((h) => h.name), ["ThemeProvider", "NestedHostProvider"])
    assert.deepStrictEqual(v7.hosts[1].reads, [
      { name: "theme", provider: "ThemeProvider", optional: false }
    ])
  })
})
