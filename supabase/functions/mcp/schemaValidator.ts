import type { JsonSchema, JsonSchemaProperty } from './types.ts';

export class SchemaValidationError extends Error {
  statusCode = 400;
  issues: string[];
  constructor(issues: string[]) {
    super(`Input validation failed: ${issues.join('; ')}`);
    this.name = 'SchemaValidationError';
    this.issues = issues;
  }
}

function validateValue(
  value: any,
  prop: JsonSchemaProperty,
  path: string,
  issues: string[]
): void {
  if (value === undefined || value === null) {
    return;
  }

  if (prop.enum && !prop.enum.includes(value)) {
    issues.push(`${path} must be one of: ${prop.enum.join(', ')}`);
    return;
  }

  if (prop.type === 'string') {
    if (typeof value !== 'string') {
      issues.push(`${path} must be a string`);
      return;
    }
    if (prop.minLength !== undefined && value.length < prop.minLength) {
      issues.push(`${path} must be at least ${prop.minLength} characters`);
    }
    if (prop.maxLength !== undefined && value.length > prop.maxLength) {
      issues.push(`${path} must be at most ${prop.maxLength} characters`);
    }
    if (prop.pattern) {
      const rx = new RegExp(prop.pattern);
      if (!rx.test(value)) {
        issues.push(`${path} has invalid format`);
      }
    }
  } else if (prop.type === 'number' || prop.type === 'integer') {
    if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
      issues.push(`${path} must be a valid number`);
      return;
    }
    if (prop.type === 'integer' && !Number.isInteger(value)) {
      issues.push(`${path} must be an integer`);
    }
    if (prop.minimum !== undefined && value < prop.minimum) {
      issues.push(`${path} must be >= ${prop.minimum}`);
    }
    if (prop.maximum !== undefined && value > prop.maximum) {
      issues.push(`${path} must be <= ${prop.maximum}`);
    }
  } else if (prop.type === 'boolean') {
    if (typeof value !== 'boolean') {
      issues.push(`${path} must be a boolean`);
    }
  } else if (prop.type === 'array') {
    if (!Array.isArray(value)) {
      issues.push(`${path} must be an array`);
      return;
    }
    if (prop.minItems !== undefined && value.length < prop.minItems) {
      issues.push(`${path} must contain at least ${prop.minItems} item(s)`);
    }
    if (prop.maxItems !== undefined && value.length > prop.maxItems) {
      issues.push(`${path} must contain at most ${prop.maxItems} item(s)`);
    }
    if (prop.items) {
      value.forEach((item, idx) => validateValue(item, prop.items!, `${path}[${idx}]`, issues));
    }
  } else if (prop.type === 'object') {
    if (typeof value !== 'object' || Array.isArray(value)) {
      issues.push(`${path} must be an object`);
      return;
    }
    if (prop.required) {
      for (const reqKey of prop.required) {
        if (value[reqKey] === undefined || value[reqKey] === null || value[reqKey] === '') {
          issues.push(`${path}.${reqKey} is required`);
        }
      }
    }
    if (prop.properties) {
      for (const [k, v] of Object.entries(value)) {
        if (prop.properties[k]) {
          validateValue(v, prop.properties[k], `${path}.${k}`, issues);
        } else if (prop.additionalProperties === false) {
          issues.push(`${path}.${k} is not an allowed property`);
        }
      }
    }
  }
}

export function validateToolInput(schema: JsonSchema, input: unknown): Record<string, any> {
  const obj = (input === undefined || input === null ? {} : input) as Record<string, any>;
  if (typeof obj !== 'object' || Array.isArray(obj)) {
    throw new SchemaValidationError(['Tool arguments must be a JSON object']);
  }

  const issues: string[] = [];

  if (schema.required) {
    for (const reqKey of schema.required) {
      if (obj[reqKey] === undefined || obj[reqKey] === null || obj[reqKey] === '') {
        issues.push(`${reqKey} is required`);
      }
    }
  }

  for (const [key, val] of Object.entries(obj)) {
    const propSchema = schema.properties[key];
    if (propSchema) {
      validateValue(val, propSchema, key, issues);
    } else if (schema.additionalProperties === false) {
      issues.push(`Unknown argument "${key}"`);
    }
  }

  if (issues.length > 0) {
    throw new SchemaValidationError(issues);
  }

  return obj;
}
