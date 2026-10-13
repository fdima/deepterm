#!/bin/bash

# Получаем текущую дату и время в формате ГГГГ-ММ-ДД_ЧЧ-ММ-СС
filename=$(date +"%Y-%m-%d_%H-%M-%S")

# Создаем пустой файл с этим именем и расширением .txt
# touch "$filename.md"

# echo "Файл $filename.md успешно создан"

./deepterm -p "Выполни инструкции из вложения" -l ./p0.md -o ./"$filename.md" -d

sed -i.bak -E 's/ ?\[citation:[0-9]+\]//g' "$filename.md"
