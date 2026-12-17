import type { EmContext, EmValueType } from './model';

// Rebase members once at the declaration site. Walking a foreign object must
// never reinterpret its local fields or scalar parents in the caller's scope.
export function scopedTypes(contexts: EmContext[]) {
  const qualified = new Map<string, EmValueType>();
  for (const context of contexts) {
    const local = new Set(context.valueTypes.map(t => t.name));
    const qualify = (name: string) => local.has(name) ? `${context.name}.${name}` : name;
    for (const type of context.valueTypes) {
      const name = qualify(type.name);
      qualified.set(name, {
        ...type, name, baseType: qualify(type.baseType),
        fields: type.fields.map(field => ({ ...field, type: qualify(field.type) }))
      });
    }
  }
  return (context: EmContext) => {
    const types = new Map(qualified);
    for (const type of context.valueTypes) types.set(type.name, type);
    return types;
  };
}
