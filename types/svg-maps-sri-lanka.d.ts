// The package's own typings point at a missing "svg-maps__common" package.
declare module "@svg-maps/sri-lanka" {
  const map: {
    label: string;
    viewBox: string;
    locations: Array<{ id: string; name: string; path: string }>;
  };
  export default map;
}
