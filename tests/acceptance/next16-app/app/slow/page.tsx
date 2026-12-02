export const dynamic = "force-dynamic";

export default function Slow() {
  console.log("SLOW_PAGE_RENDERED");
  return <p>SLOW-PAGE</p>;
}
