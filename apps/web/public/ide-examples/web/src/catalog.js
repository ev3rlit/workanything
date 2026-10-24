import Papa from "../vendor/papaparse.js";

export function parseProducts(source) {
  const result = Papa.parse(source, {
    header: true,
    delimiter: ",",
    skipEmptyLines: "greedy",
    dynamicTyping: false,
  });
  if (result.errors.length) {
    const error = result.errors[0];
    throw new Error(
      `data/products.csv:${(error.row ?? 0) + 2}:1 ${error.message}`,
    );
  }
  if (result.meta.fields?.join(",") !== "sku,name,price,stock,category")
    throw new Error(
      "data/products.csv:1:1 헤더는 sku,name,price,stock,category 순서여야 합니다. 구분자는 쉼표입니다.",
    );
  if (!result.data.length || result.data.length > 100)
    throw new Error("data/products.csv:2:1 상품은 1~100행이어야 합니다.");
  const ids = new Set();
  return result.data.map((row, index) => {
    const fail = (message) => {
      throw new Error(`data/products.csv:${index + 2}:1 ${message}`);
    };
    if (!row.sku.trim() || ids.has(row.sku))
      fail("sku는 비어 있지 않은 고유 값이어야 합니다.");
    ids.add(row.sku);
    if (!row.name.trim() || row.name.length > 100 || row.category.length > 50)
      fail("상품 이름 또는 분류를 확인하세요.");
    const price = Number(row.price),
      stock = Number(row.stock);
    if (
      row.price.trim() === "" ||
      !Number.isFinite(price) ||
      price < 0 ||
      price > 10000000
    )
      fail("price는 0~10000000 사이의 금액이어야 합니다.");
    if (
      row.stock.trim() === "" ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      stock > 10000
    )
      fail("stock은 0~10000 사이의 정수여야 합니다.");
    return {
      sku: row.sku,
      name: row.name,
      price,
      stock,
      category: row.category,
    };
  });
}

const money = new Intl.NumberFormat("ko-KR", {
  style: "currency",
  currency: "KRW",
  maximumFractionDigits: 0,
});
const controller = new AbortController();
window.addEventListener("pagehide", () => controller.abort(), { once: true });
try {
  const response = await fetch(
    new URL("../data/products.csv", import.meta.url),
    { signal: controller.signal },
  );
  if (!response.ok)
    throw new Error(
      `data/products.csv:1:1 파일 읽기 실패 (${response.status})`,
    );
  const products = parseProducts(await response.text());
  const filter = document.querySelector("#filter");
  const render = () => {
    const query = filter.value.trim().toLocaleLowerCase("ko");
    const visible = products.filter((item) =>
      `${item.name} ${item.category}`.toLocaleLowerCase("ko").includes(query),
    );
    const body = document.querySelector("#products");
    body.replaceChildren(
      ...visible.map((product) => {
        const row = document.createElement("tr");
        row.dataset.sku = product.sku;
        for (const [index, value] of [
          product.name,
          product.category,
          money.format(product.price),
          String(product.stock),
        ].entries()) {
          const cell = document.createElement("td");
          cell.textContent = value;
          if (index > 1) cell.className = "number";
          row.append(cell);
        }
        return row;
      }),
    );
    document.querySelector("#status").textContent =
      `${visible.length}개 표시 / 전체 ${products.length}개 · data/products.csv`;
    const total = visible.reduce(
      (sum, product) => sum + product.price * product.stock,
      0,
    );
    document.querySelector("#total").textContent = money.format(total);
    document.querySelector("#total").dataset.value = String(total);
  };
  filter.addEventListener("input", render);
  render();
  window.catalogDemo = Object.freeze({
    getProducts: () => structuredClone(products),
  });
} catch (error) {
  if (!controller.signal.aborted) {
    const failure = document.querySelector("#failure");
    failure.hidden = false;
    failure.textContent =
      error instanceof Error ? error.message : String(error);
    document.querySelector("#status").textContent =
      "파일 오류 · 원문 수정 후 다시 실행하세요";
    console.error(error);
  }
}
