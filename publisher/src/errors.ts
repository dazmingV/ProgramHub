export class PublisherError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "PublisherError";
  }
}

export const isPublisherError = (error: unknown): error is PublisherError =>
  error instanceof PublisherError;
