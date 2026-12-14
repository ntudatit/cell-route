TARGET := riscv64imac-unknown-none-elf

.PHONY: build test
build:
	cargo build --locked --release --target $(TARGET) -p circle --bin circle

test: build
	cargo test --locked -p circle-tests
