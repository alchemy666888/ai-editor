declare module "*.module.css" {
  const classes: { readonly [key: string]: string };
  export default classes;
}

declare module "@xterm/xterm/css/xterm.css";
