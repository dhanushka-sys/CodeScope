export default async function ProductsPage() {
  const response = await fetch("http://127.0.0.1:4100/api/products");
  if (!response.ok) {
    throw new Error("Failed to load products.");
  }

  const products: { id: number; name: string }[] = await response.json();
  return (
    <ul>
      {products.map(({ id, name }) => <li key={id}>{name}</li>)}
    </ul>
  );
}
