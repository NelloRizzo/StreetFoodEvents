from itertools import product

ticket_template = input("Formato numero ticket (A - per lettera, 0 - per cifra): ")
letters = len([l for l in ticket_template.upper() if l == "A"])
ciphers = len([n for n in ticket_template if n == "0"])
print(f"Totale lettere: {letters} - Totale cifre: {ciphers}")

end_letters = input("Serie finale lettera (es. ABZ): ").upper()
if len(end_letters) != letters:
    exit(-1)

count = int(input("Fine numerazione interna: "))
if count > pow(10, ciphers):
    exit(-1)

alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


for comb in product(alphabet, repeat=letters):
    l = "".join(comb)
    for n in range(1, count + 1):
        ticket = f"{l}-{n:0{ciphers}d}"
        print(ticket)
    if l == end_letters:
        break
