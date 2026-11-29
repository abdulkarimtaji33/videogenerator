export class VoiceStudioError extends Error {
  constructor(message: string, public status = 0) {
    super(message);
    this.name = "VoiceStudioError";
  }
}
