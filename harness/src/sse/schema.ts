import { Schema } from "effect";
import { isJsonMedia, type loadOpenApi } from "../http/document.ts";
import { fields, schemaNode, validateSchema } from "../http/schema.ts";
import type { SseFrame } from "./frames.ts";

type Publication = Awaited<ReturnType<typeof loadOpenApi>>;
type StreamDeclaration = {
  readonly schema: typeof schemaNode.Type;
  readonly "x-effect-stream"?: typeof fields.Type | undefined;
};

const readObject = Schema.decodeUnknownSync(fields);
const readNode = Schema.decodeUnknownSync(schemaNode);
const readReference = Schema.decodeUnknownSync(Schema.String);
const readAlternatives = Schema.decodeUnknownSync(
  Schema.NonEmptyArray(schemaNode),
);
const readKind = Schema.decodeUnknownSync(Schema.NonEmptyString);
const readKinds = Schema.decodeUnknownSync(
  Schema.NonEmptyArray(Schema.NonEmptyString),
);
const readExtension = Schema.decodeUnknownSync(
  Schema.Struct({
    encoding: Schema.Literal("sse"),
    failureEvent: Schema.optional(Schema.NonEmptyString),
    causeSchema: Schema.optional(schemaNode),
  }),
);

export function compileStream(
  declaration: StreamDeclaration,
  publication: Publication,
) {
  function objectSchema(
    raw: unknown,
    references = new Set<string>(),
  ): typeof fields.Type {
    const object = readObject(raw);
    if (object.$ref === undefined) return object;
    const ref = readReference(object.$ref);
    const component = /^#\/components\/schemas\/([^/]+)$/u.exec(ref)?.[1];
    if (!component || references.has(ref) || Object.keys(object).length !== 1)
      throw new Error("Unsupported SSE schema reference");
    references.add(ref);
    const name = decodeURIComponent(component)
      .replaceAll("~1", "/")
      .replaceAll("~0", "~");
    if (!Object.hasOwn(publication.components, name))
      throw new Error(`Unknown SSE schema component ${name}`);
    return objectSchema(publication.components[name], references);
  }

  const root = objectSchema(declaration.schema);
  const keyword = root.anyOf === undefined ? "oneOf" : "anyOf";
  const variants = root[keyword];
  if (
    variants !== undefined &&
    Object.keys(root).some(
      (key) => key !== keyword && key !== "title" && key !== "description",
    )
  )
    throw new Error("Unsupported siblings of the SSE event union");
  const events = new Map<string, { wire?: Schema.Top; data?: Schema.Top }>();
  const add = (
    kind: string,
    contract: { wire?: Schema.Top; data?: Schema.Top },
  ) => {
    if (events.has(kind))
      throw new Error(`Duplicate SSE event declaration ${kind}`);
    events.set(kind, contract);
  };
  for (const variant of variants === undefined
    ? [root]
    : readAlternatives(variants)) {
    const envelope = objectSchema(variant);
    const properties = readObject(envelope.properties);
    const event = objectSchema(properties.event);
    const kinds =
      event.const === undefined
        ? readKinds(event.enum)
        : [readKind(event.const)];
    const { contentMediaType, contentSchema, ...wireData } = objectSchema(
      properties.data,
    );
    if (
      contentMediaType !== undefined &&
      (typeof contentMediaType !== "string" || !isJsonMedia(contentMediaType))
    )
      throw new Error("SSE event data must declare a JSON content media type");
    const wire = publication.compile({
      ...envelope,
      properties: { ...properties, data: wireData },
    });
    const data =
      contentSchema === undefined
        ? undefined
        : publication.compile(readNode(contentSchema));
    for (const kind of kinds) add(kind, { wire, ...(data && { data }) });
  }

  if (declaration["x-effect-stream"] !== undefined) {
    const { failureEvent, causeSchema } = readExtension(
      declaration["x-effect-stream"],
    );
    if (causeSchema !== undefined && failureEvent !== undefined)
      add(failureEvent, { data: publication.compile(causeSchema) });
    else if (causeSchema !== undefined || failureEvent !== undefined)
      throw new Error(
        "SSE failure declaration requires both failureEvent and causeSchema",
      );
  }

  return (observation: SseFrame) => {
    const { frame, wireData } = observation;
    const contract = events.get(frame.event);
    if (!contract)
      throw new Error(
        `/frame/event: undeclared SSE event kind ${JSON.stringify(frame.event)}`,
      );
    if (contract.wire)
      validateSchema(contract.wire, { ...frame, data: wireData }, "/frame");
    if (contract.data) validateSchema(contract.data, frame.data, "/frame/data");
  };
}
