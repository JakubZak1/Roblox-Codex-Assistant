const supportsColor = Boolean(process.stdout.isTTY && !process.env.NO_COLOR);

const color = (code: number, value: string): string =>
  supportsColor ? `\u001b[${code}m${value}\u001b[0m` : value;

export const logger = {
  heading(message: string): void {
    console.log(`\n${color(36, message)}`);
  },

  info(message: string): void {
    console.log(color(36, `i ${message}`));
  },

  success(message: string): void {
    console.log(color(32, `OK ${message}`));
  },

  warn(message: string): void {
    console.warn(color(33, `WARN ${message}`));
  },

  error(message: string): void {
    console.error(color(31, `ERROR ${message}`));
  },

  dim(message: string): void {
    console.log(color(90, message));
  },
};
