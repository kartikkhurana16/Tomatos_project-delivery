const SUPPORTED_STATUS_CODES = new Set([200, 201, 204]);

export class ApiResponse {
  constructor(statusCode, data) {
    if (!SUPPORTED_STATUS_CODES.has(statusCode)) {
      throw new Error(`ApiResponse does not support status code ${statusCode}`);
    }
    this.statusCode = statusCode;
    this.data = data;
  }

  send(res) {
    if (this.statusCode === 204) {
      return res.status(204).end();
    }
    return res.status(this.statusCode).json(this.data);
  }
}
