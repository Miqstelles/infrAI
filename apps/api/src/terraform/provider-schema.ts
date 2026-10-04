type SchemaObject = Record<string, unknown>;
const object = (value: unknown): SchemaObject | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as SchemaObject)
    : undefined;

function metadata(value: SchemaObject, excluded: string[]) {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key]) =>
        !["description", "description_kind", ...excluded].includes(key),
    ),
  );
}

function compactAttributes(value: unknown) {
  const attributes: SchemaObject = {};
  for (const [name, attribute] of Object.entries(object(value) ?? {})) {
    const descriptor = object(attribute);
    if (!descriptor) continue;
    if (descriptor.computed && !descriptor.optional && !descriptor.required)
      continue;
    const compact: SchemaObject = {};
    for (const [field, detail] of Object.entries(descriptor)) {
      if (field === "description" || field === "description_kind") continue;
      if (
        [
          "required",
          "optional",
          "computed",
          "sensitive",
          "deprecated",
        ].includes(field) &&
        !detail
      )
        continue;
      const alias =
        {
          type: "t",
          nested_type: "nt",
          required: "r",
          optional: "o",
          computed: "c",
          sensitive: "s",
          deprecated: "d",
        }[field] ?? field;
      // Type expressions and unknown extensions are opaque. Their object
      // members are application names, not provider-schema metadata.
      compact[alias] =
        field === "nested_type" && object(detail)
          ? compactNestedType(object(detail)!)
          : detail;
    }
    attributes[name] = compact;
  }
  return attributes;
}

function compactNestedType(value: SchemaObject): SchemaObject {
  return {
    ...metadata(value, ["attributes"]),
    ...(value.attributes ? { a: compactAttributes(value.attributes) } : {}),
  };
}

function compactBlock(value: SchemaObject): SchemaObject {
  const blocks: SchemaObject = {};
  for (const [name, item] of Object.entries(object(value.block_types) ?? {})) {
    const descriptor = object(item);
    if (!descriptor) continue;
    // Dictionary keys always stay intact, including blocks named attributes,
    // description or block_types.
    blocks[name] = {
      ...metadata(descriptor, ["block"]),
      ...(object(descriptor.block)
        ? { block: compactBlock(object(descriptor.block)!) }
        : {}),
    };
  }
  return {
    ...metadata(value, ["attributes", "block_types"]),
    ...(value.attributes ? { a: compactAttributes(value.attributes) } : {}),
    ...(value.block_types ? { b: blocks } : {}),
  };
}

/** Compact names save prompt tokens while retaining types, flags and nested blocks. */
export function compactProviderSchema(value: unknown): unknown {
  const schema = object(value);
  if (!schema) return value;
  return {
    ...metadata(schema, ["block"]),
    ...(object(schema.block)
      ? { block: compactBlock(object(schema.block)!) }
      : {}),
  };
}
