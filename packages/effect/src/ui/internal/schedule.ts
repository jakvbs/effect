/**
 * The one pure scheduling rule for Command modes and interrupts, shared by the
 * runtime and `Story` so the two can't drift apart.
 *
 * @internal
 * @since 4.2.0
 */
import type * as Command from "../Command.ts"

/**
 * A run the scheduler knows about: a Command that is running, waiting to run,
 * awaiting (its fiber has exited and its result hasn't been delivered), or
 * stopping (it was stopped and its fiber hasn't exited). A result of
 * `Component.noop` is delivered as nothing, but awaits all the same.
 *
 * @internal
 */
export interface Entry<A> {
  readonly name: string
  /** The group key, or `undefined` for a Command without `group`. */
  readonly key: string | undefined
  readonly mode: Command.Mode
  readonly status: Status
  readonly value: A
  /** Predicate attached by `Step.runWhile`, when the run is scoped to the Model. */
  readonly holds?: ((model: any) => boolean) | undefined
  /** Whether an `awaiting` run is currently delivering its own reply (no held message). */
  readonly delivering?: boolean | undefined
}

/**
 * Where a run is: `running`, `queued` behind a running or stopping run of its
 * group, `awaiting`: its fiber exited and its result (a message or
 * `Component.noop`) waits, on its own `Command.afterRefetch` wait or, under
 * `queue`, behind an earlier result of its group, or `stopping`: it was
 * stopped and its fiber, cleanup included, hasn't exited. A run is over when
 * its fiber exits, so a stopping run still holds its group.
 *
 * @internal
 */
export type Status = "running" | "queued" | "awaiting" | "stopping"

/**
 * What to do with an issued Command, and which in-flight entries it interrupts.
 *
 * @internal
 */
export interface Decision<A> {
  readonly action: "start" | "queue" | "none"
  readonly interrupt: ReadonlyArray<Entry<A>>
}

const sameGroup = <A>(
  entry: Entry<A>,
  name: string,
  key: string | undefined
): boolean => entry.name === name && entry.key === key

/** Whether a run holds its group: its fiber hasn't exited. */
const holds = <A>(entry: Entry<A>): boolean => entry.status === "running" || entry.status === "stopping"

/**
 * Decides how an issued Command relates to the in-flight runs of its instance.
 *
 * Concurrency is grouped by Command name plus the group key of its `group`
 * fields. `concurrent` always starts. `switch` interrupts the group's
 * running, queued and awaiting runs, and waits until every fiber it cut has
 * exited. `queue` waits while the group has a running or stopping run: an
 * awaiting one doesn't hold it. An `Interrupt` starts nothing and interrupts
 * every run with its name, or only those with its group key when it has one.
 * A stopping run is never interrupted again.
 *
 * A run that waits is queued. The caller stops the interrupted runs and
 * starts the queued run with `next` once nothing holds the group, at once
 * when no run it cut had a fiber.
 *
 * @internal
 */
export const schedule = <A>(
  inFlight: ReadonlyArray<Entry<A>>,
  command: Command.Command<any, any>
): Decision<A> => {
  const live = inFlight.filter((entry) => entry.status !== "stopping")
  if (command._tag === "Interrupt") {
    return {
      action: "none",
      interrupt: live.filter((entry) =>
        entry.name === command.name &&
        (command.groupKey === undefined || entry.key === command.groupKey)
      )
    }
  }
  const group = inFlight.filter((entry) => sameGroup(entry, command.name, command.groupKey))
  switch (command.mode) {
    case "concurrent":
      return { action: "start", interrupt: [] }
    case "switch":
      return {
        action: group.some(holds) ? "queue" : "start",
        interrupt: group.filter((entry) => entry.status !== "stopping")
      }
    case "queue":
      return { action: group.some(holds) ? "queue" : "start", interrupt: [] }
  }
}

/**
 * The run that starts now in `run`'s group: the oldest queued one, once
 * `inFlight` has no running or stopping run in the group. An awaiting run
 * doesn't hold the queue.
 *
 * @internal
 */
export const next = <A>(
  inFlight: ReadonlyArray<Entry<A>>,
  run: Entry<A>
): Entry<A> | undefined => {
  const group = inFlight.filter((entry) => sameGroup(entry, run.name, run.key))
  if (group.some(holds)) return undefined
  return group.find((entry) => entry.status === "queued")
}

const predicates = new WeakMap<object, (model: any) => boolean>()

/**
 * Returns a shallow copy of `command` scoped to `holds`, leaving `Interrupt`
 * commands untouched. Stored in a `WeakMap` so the command's own enumerable
 * properties stay identical for assertions and serialization.
 *
 * @internal
 */
export const withPredicate = <C extends Command.Command<any, any>>(
  command: C,
  holds: (model: any) => boolean
): C => {
  if (command._tag === "Interrupt") return command
  const copy = Object.assign(Object.create(Object.getPrototypeOf(command)), command)
  predicates.set(copy, holds)
  return copy
}

/**
 * Reads the `Step.runWhile` predicate attached to `command`, if any.
 *
 * @internal
 */
export const predicateOf = (
  command: Command.Command<any, any>
): ((model: any) => boolean) | undefined => predicates.get(command)

/**
 * Whether `command` may start for `model`: always `true` without a `runWhile`
 * predicate, otherwise `holds(model)`.
 *
 * @internal
 */
export const holdsAt = (
  command: Command.Command<any, any>,
  model: unknown
): boolean => {
  const predicate = predicates.get(command)
  return predicate === undefined || predicate(model)
}

/**
 * Whether an in-flight entry should be interrupted for `model`. Skips runs
 * that are already `stopping`, and `awaiting` runs currently delivering their
 * own reply (`delivering: true`), so a reply that leaves its own phase logs
 * `CommandEnded` instead of a spurious interrupt.
 *
 * @internal
 */
export const shouldInterrupt = <A>(
  entry: Entry<A>,
  model: unknown
): boolean =>
  entry.status !== "stopping" &&
  entry.delivering !== true &&
  entry.holds !== undefined &&
  !entry.holds(model)

/**
 * The in-flight runs whose `Step.runWhile` predicate no longer holds for `model`.
 *
 * @internal
 */
export const expired = <A>(
  inFlight: ReadonlyArray<Entry<A>>,
  model: unknown
): ReadonlyArray<Entry<A>> => inFlight.filter((entry) => shouldInterrupt(entry, model))

/**
 * Returns the next awaiting run whose result is ready to deliver. Under
 * `queue`, selects the group's oldest awaiting run to preserve issue order;
 * otherwise selects `entry`. Returns nothing until the selected run's own
 * wait has ended (`ready`).
 *
 * @internal
 */
export const deliverable = <A>(
  inFlight: ReadonlyArray<Entry<A>>,
  entry: Entry<A>,
  ready: (value: A) => boolean
): Entry<A> | undefined => {
  const next = entry.mode === "queue"
    ? inFlight.find((other) => sameGroup(other, entry.name, entry.key) && other.status === "awaiting")
    : inFlight.find((other) => other.value === entry.value && other.status === "awaiting")
  return next !== undefined && ready(next.value) ? next : undefined
}
