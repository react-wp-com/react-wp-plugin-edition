/**
 * Tags on marketplace and developer-shop plugins (rwp_plugins.tags, dev_products.tags). The database cleans them the same way
 * (lower case, single spaces, no duplicates) and refuses more than five; this is the same rule while the person types.
 */
export const MAX_PLUGIN_TAGS = 5;
export const MAX_PLUGIN_TAG_LENGTH = 24;

export const cleanPluginTag = (value: string) =>
  value.toLowerCase().replace(/[<>"]/g, '').replace(/[\s,]+/g, ' ').trim().slice(0, MAX_PLUGIN_TAG_LENGTH).trim();
