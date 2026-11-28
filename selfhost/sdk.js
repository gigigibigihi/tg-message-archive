// Корневой `sdk` своего рантайма: база и fetch — те же, что в локальной замене для тестов
// (Drizzle поверх libsql), Bot API — настоящий (selfhost/api.js).
export { db } from '../sdk-shim/db.js';
export { fetch, FormData } from '../sdk-shim/fetch.js';
export { api, BotApiError, InputFile } from './api.js';

export class EndpointError extends Error {
  /**
   * @param {string} description
   * @param {Record<string, any>} [parameters]
   */
  constructor(description, parameters) {
    if (typeof description !== 'string') throw new TypeError('EndpointError description must be a string');
    super(description);
    this.name = 'EndpointError';
    this.description = description;
    this.parameters = parameters ?? {};
  }
}
