import { describe, expect, it } from "vitest";
import { ageFrom, brasiliaISO, dateBR, isValidCNPJ, isValidCPF, maskCNPJ, maskCPF, maskPhone, money, parseMoney } from "./format";

describe("formatos brasileiros", () => {
  it("valida CPF", () => {
    expect(isValidCPF("529.982.247-25")).toBe(true);
    expect(isValidCPF("529.982.247-24")).toBe(false);
    expect(isValidCPF("111.111.111-11")).toBe(false);
  });
  it("aplica máscaras", () => {
    expect(maskCPF("52998224725")).toBe("529.982.247-25");
    expect(maskPhone("11987654321")).toBe("(11) 98765-4321");
  });
  it("formata moeda e data", () => {
    expect(money(1234.5).replace(/\s/g, " ")).toBe("R$ 1.234,50");
    expect(dateBR("2026-12-10")).toBe("10/12/2026");
  });
  it("interpreta valores digitados", () => {
    expect(parseMoney("1.234,56")).toBe("1234.56");
    expect(parseMoney("99.90")).toBe("99.90");
  });
  it("calcula idade", () => {
    expect(ageFrom("2000-01-01", new Date("2026-12-10T12:00:00Z"))).toBe(26);
    expect(ageFrom("2000-12-31", new Date("2026-12-10T12:00:00Z"))).toBe(25);
  });
  it("monta horário de Brasília", () => {
    expect(brasiliaISO("2026-12-10", "09:30")).toBe("2026-12-10T09:30:00-03:00");
  });
});

describe("CNPJ", () => {
  it("valida e formata", () => {
    expect(isValidCNPJ("11.222.333/0001-81")).toBe(true);
    expect(isValidCNPJ("11222333000180")).toBe(false);
    expect(isValidCNPJ("00000000000000")).toBe(false);
    expect(maskCNPJ("11222333000181")).toBe("11.222.333/0001-81");
  });
});
