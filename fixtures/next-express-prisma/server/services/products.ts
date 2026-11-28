import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export function listProducts() {
  return prisma.product.findMany({ orderBy: { name: "asc" } });
}
