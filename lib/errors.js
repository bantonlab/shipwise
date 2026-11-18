/**
 * Small helpers for errors that cross a `catch`, where TypeScript only knows `unknown`.
 */

/**
 * The message of something caught, whatever was thrown.
 *
 * @param {unknown} err - The caught value.
 * @returns {string} Its message when it's an Error, else its string form.
 */
export function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
