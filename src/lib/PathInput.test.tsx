import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PathInput } from "./PathInput";
import { browseLocalDirectory } from "./localFilesystem";

vi.mock("./localFilesystem", () => ({ browseLocalDirectory: vi.fn() }));

describe("PathInput", () => {
  beforeEach(() => vi.mocked(browseLocalDirectory).mockReset());
  afterEach(() => cleanup());

  it("opens at the previously selected directory", async () => {
    vi.mocked(browseLocalDirectory).mockResolvedValue({ path: "D:/temu/商品图/3：4", entries: [] });
    render(<PathInput value="D:/temu/商品图/3：4" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "选择文件夹" }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith("D:/temu/商品图/3：4"));
    expect(screen.getAllByText("D:/temu/商品图/3：4").length).toBeGreaterThan(0);
  });

  it("returns the selected folder absolute path", async () => {
    vi.mocked(browseLocalDirectory)
      .mockResolvedValueOnce({ path: "D:/temu/商品图/DYX202604010001", entries: [] })
      .mockResolvedValueOnce({
        path: "D:/temu/商品图",
        entries: [{ name: "3：4", path: "D:/temu/商品图/3：4", isDirectory: true, size: 0 }],
      })
      .mockResolvedValueOnce({ path: "D:/temu/商品图/3：4", entries: [] });
    const onChange = vi.fn();
    render(<PathInput value="D:/temu/商品图/DYX202604010001" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "选择文件夹" }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith("D:/temu/商品图/DYX202604010001"));
    fireEvent.click(screen.getByRole("button", { name: "上一级" }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith("D:/temu/商品图"));
    fireEvent.click(screen.getByRole("button", { name: "3：4" }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith("D:/temu/商品图/3：4"));
    fireEvent.click(screen.getByRole("button", { name: "选择此文件夹" }));
    expect(onChange).toHaveBeenCalledWith("D:/temu/商品图/3：4");
  });

  it("returns the actual Excel file path", async () => {
    vi.mocked(browseLocalDirectory).mockResolvedValue({
      path: "D:/temu/商品图",
      entries: [{ name: "上架.xlsx", path: "D:/temu/商品图/上架.xlsx", isDirectory: false, size: 1024 }],
    });
    const onChange = vi.fn();
    render(<PathInput value="D:/temu/商品图/旧表.xlsx" onChange={onChange} mode="file" />);
    fireEvent.click(screen.getByRole("button", { name: "选择文件" }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith("D:/temu/商品图"));
    fireEvent.click(screen.getByRole("button", { name: "上架.xlsx" }));
    expect(onChange).toHaveBeenCalledWith("D:/temu/商品图/上架.xlsx");
  });

  it("clears the selected path", () => {
    const onChange = vi.fn();
    render(<PathInput value="D:/temu/watermark.png" onChange={onChange} mode="file" />);
    fireEvent.click(screen.getByRole("button", { name: "清空" }));
    expect(onChange).toHaveBeenCalledWith("");
  });
  it("shows the desktop in the local root instead of opening it automatically", async () => {
    vi.mocked(browseLocalDirectory).mockResolvedValue({
      path: "",
      entries: [{ name: "桌面", path: "C:/Users/test/Desktop", isDirectory: true, size: 0 }],
    });
    render(<PathInput value="" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /选择文件夹|鏂囦欢澶?/ }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith(""));
    expect(screen.getByRole("button", { name: "桌面" })).toBeTruthy();
    expect(browseLocalDirectory).toHaveBeenCalledTimes(1);
  });
  it("returns from a drive root to the local roots", async () => {
    vi.mocked(browseLocalDirectory)
      .mockResolvedValueOnce({ path: "D:/", entries: [] })
      .mockResolvedValueOnce({
        path: "",
        entries: [{ name: "C:/", path: "C:/", isDirectory: true, size: 0 }],
      });
    render(<PathInput value="D:/" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /选择文件夹|鏂囦欢澶?/ }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith("D:/"));
    fireEvent.click(screen.getByRole("button", { name: "上一级" }));
    await waitFor(() => expect(browseLocalDirectory).toHaveBeenCalledWith(""));
    expect(screen.getByRole("button", { name: "C:/" })).toBeTruthy();
  });});