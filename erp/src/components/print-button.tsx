"use client";
import { Printer } from "lucide-react";
export const PrintButton = ({ label }: { label: string }) => <button className="btn" onClick={() => window.print()}><Printer size={16} aria-hidden />{label}</button>;
