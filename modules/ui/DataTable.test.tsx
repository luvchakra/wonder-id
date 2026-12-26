// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/policies",
  useSearchParams: () => new URLSearchParams(),
}));

import { DataTable, type DataTableColumn, type TableState } from "./DataTable";

type Row = { id: string; name: string };
const rows: Row[] = [{ id: "1", name: "Finance policy" }];
const state: TableState = { page: 1, pageSize: 25, sortKey: null, sortDir: "asc", filter: "", setPage: vi.fn(), setSort: vi.fn(), setFilter: vi.fn() };
const columns: DataTableColumn<Row>[] = [
  { key: "name", header: "Name", render: (r) => <a href={`/policies/${r.id}`}>{r.name}</a> },
  { key: "evidence", header: "Evidence", render: () => <button type="button">View evidence</button> },
];

// The phone card list is the <ul> shown below md.
function phoneCard(container: HTMLElement) {
  return container.querySelector("ul.md\\:hidden > li > *") as HTMLElement;
}

describe("DataTable phone cards", () => {
  it("a row without a click action is a plain box, so its links and buttons work and no button nests in another", () => {
    const { container } = render(<DataTable rows={rows} columns={columns} getRowId={(r) => r.id} totalCount={1} state={state} emptyTitle="None" />);
    const card = phoneCard(container);
    expect(card.tagName).toBe("DIV");
    expect(card.querySelector("a")).toHaveAttribute("href", "/policies/1");
    expect(container.querySelector("button button")).toBeNull();
    expect(container.querySelector("button[disabled] a")).toBeNull();
  });

  it("a row with a click action is a button that calls it", () => {
    const onRowClick = vi.fn();
    const plain: DataTableColumn<Row>[] = [{ key: "name", header: "Name", render: (r) => r.name }];
    const { container } = render(<DataTable rows={rows} columns={plain} getRowId={(r) => r.id} totalCount={1} state={state} emptyTitle="None" onRowClick={onRowClick} />);
    const card = phoneCard(container);
    expect(card.tagName).toBe("BUTTON");
    fireEvent.click(card);
    expect(onRowClick).toHaveBeenCalledWith(rows[0]);
  });
});
